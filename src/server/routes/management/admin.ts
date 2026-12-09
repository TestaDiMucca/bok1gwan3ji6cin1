import { regenerateClubColors } from '#server/management/artwork/club-colors';
import { uploadSettings } from '#server/management/artwork/artwork';
import { basename, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { defaultLeagueSeed } from '#data/generation/league-defaults';
import type { HostPlayback } from '#server/league/running/host-playback';
import { simulatableRounds } from '#server/league/current-round';
import { fastForwardLeague } from '#server/league/running/slate-runner';
import { activity } from '#server/management/accounts';
import { conflict, invalid, object } from '#server/management/errors';
import {
  effectiveLeaguePlayback,
  listLeaguePlaybackSettings,
  parseLeaguePlaybackSettings,
  parsePlaybackSettings,
  saveLeaguePlaybackSettings,
  savePlaybackSettings,
} from '#server/management/playback-settings';
import { regenerateNeutralPlayerTraits } from '#server/management/players/player-traits';
import { backfillSecondaryPositions } from '#server/management/players/secondary-positions';
import {
  readReseedSelection,
  reseedLeagues,
  resetCurrentSeasons,
} from '#server/management/world/world-maintenance';
import { backUpDatabase } from '#server/storage/world/world-backup';
import { acquireWorldLease } from '#server/storage/world/world-lease';
import { requireSession } from './auth.ts';

export function registerWorldAdministration(
  app: FastifyInstance,
  db: DatabaseSync,
  host: HostPlayback,
) {
  const route = '/api/manage/admin';
  app.get(route, (req) => {
    requireSession(db, req, true);
    return {
      settings: host.settings(),
      leagues: listLeaguePlaybackSettings(db),
      uploads: uploadSettings(db),
      maintenanceAvailable: Boolean(host.directory),
      defaultSeed: defaultLeagueSeed,
      rounds: host.directory ? simulatableRounds(db) : [],
    };
  });

  app.put<{ Params: { id: string } }>(`${route}/playback/leagues/:id`, (req) => {
    const { account } = requireSession(db, req, true);
    if (host.busy()) conflict('World maintenance is already in progress.');
    const saved = saveLeaguePlaybackSettings(
      db,
      req.params.id,
      parseLeaguePlaybackSettings(req.body),
    );
    activity(db, account.username, 'Updated playback settings', saved.name);
    return saved;
  });

  app.put(`${route}/playback`, (req) => {
    requireSession(db, req, true);
    const settings = parsePlaybackSettings(req.body);
    if (settings.revision !== host.settings().revision) conflict();
    return host.exclusive(() => {
      const { account } = requireSession(db, req, true);
      const saved = savePlaybackSettings(db, settings);
      activity(db, account.username, 'Updated playback settings', 'World');
      return saved;
    });
  });

  app.post(`${route}/club-colors`, (req) => {
    const { account } = requireSession(db, req, true);
    const updated = regenerateClubColors(db);
    activity(db, account.username, 'Regenerated club colors', String(updated));
    return { updated };
  });

  app.post(`${route}/traits`, (req) => {
    const { account } = requireSession(db, req, true);
    const updated = regenerateNeutralPlayerTraits(db);
    activity(db, account.username, 'Regenerated neutral player traits', String(updated));
    return { updated };
  });

  app.post(`${route}/secondary-positions`, (req) => {
    const { account } = requireSession(db, req, true);
    if (host.busy()) conflict('World maintenance is already in progress.');
    const updated = backfillSecondaryPositions(db);
    activity(db, account.username, 'Backfilled secondary positions', String(updated));
    return { updated };
  });

  app.post(`${route}/maintenance`, (req) => {
    requireSession(db, req, true);
    const { confirmation, action, seed, preset, skipBackup = false } = object(req.body);
    if (action !== 'reset' && action !== 'reseed') invalid('Choose a world maintenance action.');
    if (confirmation !== action.toUpperCase()) invalid(`Type ${action.toUpperCase()} to confirm.`);
    if (typeof skipBackup !== 'boolean' || (skipBackup && action !== 'reset'))
      invalid('Only a season reset can skip its backup.');
    const selection = action === 'reseed' ? readReseedSelection(seed, preset) : undefined;
    const { directory } = host;
    if (!directory) conflict('World maintenance requires a persistent database.');
    return host.exclusive(async () => {
      using publication = acquireWorldLease(directory, 'publication');
      const backup = skipBackup ? null : basename(await backUpDatabase(db, publication.directory));
      const { account } = requireSession(db, req, true);
      const leagues = selection
        ? reseedLeagues(db, selection.seed, selection.preset)
        : resetCurrentSeasons(db, Date.now());
      activity(
        db,
        account.username,
        selection ? 'Reseeded leagues' : 'Reset current seasons',
        backup ?? 'Backup skipped',
      );
      return { backup, leagues };
    });
  });

  app.post(`${route}/round`, (req) => {
    requireSession(db, req, true);
    const { leagueId, seasonId, slate } = object(req.body);
    if (
      typeof leagueId !== 'string' ||
      typeof seasonId !== 'string' ||
      typeof slate !== 'number' ||
      !Number.isSafeInteger(slate) ||
      slate < 1
    ) {
      invalid('Select a current constant-play league round.');
    }
    const { directory } = host;
    if (!directory) conflict('Round simulation requires a persistent database.');
    return host.exclusive(async () => {
      const { account } = requireSession(db, req, true);
      const round = simulatableRounds(db).find((candidate) => candidate.leagueId === leagueId);
      if (!round || round.seasonId !== seasonId || round.slate !== slate)
        conflict('That round is no longer available. Select the current round.');
      using publication = acquireWorldLease(directory, 'publication');
      const finalized = await fastForwardLeague(db, join(publication.directory, 'world.sqlite'), {
        leagueId,
        limit: { kind: 'single-round', slate },
        signal: new AbortController().signal,
        slatePauseMs: host.settings().roundPauseMs,
        leaguePacing: (id) => effectiveLeaguePlayback(db, id, host.settings()),
      });
      activity(db, account.username, 'Simulated round', `${round.leagueName} · ${slate}`);
      return { slate, finalized };
    });
  });
}
