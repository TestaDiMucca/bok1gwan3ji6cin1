import { marketRetentionCandidates } from '#server/baseball/offseason/market/retention';
import { uploadSettings } from '#server/application/management/artwork/artwork';
import { basename } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { defaultLeagueSeed } from '#data/generation/league-defaults';
import type { HostPlayback } from '#server/baseball/league/running/host-playback';
import { catchUpLeagues } from '#server/baseball/league/catch-up';
import { simulatableRounds } from '#server/baseball/league/current-round';
import { runAdminTask } from '#server/infrastructure/workers/admin-runner';
import { conflict, invalid, object } from '#server/application/management/errors';
import {
  listLeaguePlaybackSettings,
  parseLeaguePlaybackSettings,
  parsePlaybackSettings,
} from '#server/application/management/playback-settings';
import { readReseedSelection } from '#server/application/management/world/world-maintenance';
import { backUpDatabase } from '#server/infrastructure/storage/world/world-backup';
import { acquireWorldLease } from '#server/infrastructure/storage/world/world-lease';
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
      catchUpLeagues: host.directory ? catchUpLeagues(db, Date.now()) : [],
    };
  });

  app.put<{ Params: { id: string } }>(`${route}/playback/leagues/:id`, (req) => {
    const { account } = requireSession(db, req, true);
    if (host.busy()) conflict('World maintenance is already in progress.');
    const settings = parseLeaguePlaybackSettings(req.body);
    return host.exclusive(() =>
      host.writeEntityCrud({
        kind: 'league-playback-settings',
        actor: account.username,
        id: req.params.id,
        input: settings,
      }),
    );
  });

  app.put(`${route}/playback`, (req) => {
    requireSession(db, req, true);
    const settings = parsePlaybackSettings(req.body);
    if (settings.revision !== host.settings().revision) conflict();
    return host.exclusive(async () => {
      const { account } = requireSession(db, req, true);
      return host.writeEntityCrud({
        kind: 'world-playback-settings',
        actor: account.username,
        id: '',
        input: settings,
      });
    });
  });

  app.post(`${route}/club-colors`, async (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeEntityCrud({
      kind: 'club-colors',
      actor: account.username,
      id: '',
      input: null,
    });
  });

  app.post(`${route}/traits`, async (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeEntityCrud({
      kind: 'player-traits',
      actor: account.username,
      id: '',
      input: null,
    });
  });

  app.post(`${route}/secondary-positions`, async (req) => {
    const { account } = requireSession(db, req, true);
    if (host.busy()) conflict('World maintenance is already in progress.');
    return host.writeEntityCrud({
      kind: 'secondary-positions',
      actor: account.username,
      id: '',
      input: null,
    });
  });

  app.get(`${route}/market-retention`, (req) => {
    requireSession(db, req, true);
    return marketRetentionCandidates(db);
  });

  app.post(`${route}/market-retention`, (req) => {
    requireSession(db, req, true);
    if (object(req.body).confirmation !== 'COMPACT') invalid('Type COMPACT to confirm.');
    const { directory } = host;
    if (!directory) conflict('World maintenance requires a persistent database.');
    return host.exclusive(async () => {
      const candidates = marketRetentionCandidates(db);
      if (!candidates.count) return { backup: null, compacted: 0, remaining: candidates };
      using publication = acquireWorldLease(directory, 'publication');
      const backup = basename(await backUpDatabase(db, publication.directory));
      const { account } = requireSession(db, req, true);
      const compacted = await host.writeMarketRetention();
      await host.writeActivity(account.username, 'Compacted market history', backup);
      return { backup, compacted, remaining: marketRetentionCandidates(db) };
    });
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
      const startedAt = Date.now();
      app.log.debug(
        {
          operation: selection ? 'league-reseed' : 'season-reset',
          event: 'started',
          seed: selection?.seed,
          preset: selection?.preset,
          skipBackup,
        },
        selection ? 'League reseed started.' : 'Current season reset started.',
      );
      using publication = acquireWorldLease(directory, 'publication');
      const backup = skipBackup ? null : basename(await backUpDatabase(db, publication.directory));
      const { account } = requireSession(db, req, true);
      const common = { directory: publication.directory, settings: host.settings() };
      const leagues = selection
        ? await runAdminTask({ ...common, kind: 'reseed', ...selection })
        : await runAdminTask({ ...common, kind: 'reset', now: Date.now() });
      await host.writeActivity(
        account.username,
        selection ? 'Reseeded leagues' : 'Reset current seasons',
        backup ?? 'Backup skipped',
      );
      app.log.debug(
        {
          operation: selection ? 'league-reseed' : 'season-reset',
          event: 'completed',
          leagues,
          backupCreated: backup !== null,
          seed: selection?.seed,
          preset: selection?.preset,
          durationMs: Date.now() - startedAt,
        },
        selection ? 'Leagues reseeded.' : 'Current seasons reset and replayed.',
      );
      return { backup, leagues };
    });
  });

  app.post(`${route}/catch-up`, (req) => {
    requireSession(db, req, true);
    if (host.simulationsPaused()) conflict('Simulation is paused.');
    const { leagueId, seasonId } = object(req.body);
    if (typeof leagueId !== 'string' || typeof seasonId !== 'string')
      invalid('Select a monthly league.');
    const { directory } = host;
    if (!directory) conflict('League catch-up requires a persistent database.');
    const cutoff = Date.now();
    return host.exclusive(async () => {
      const startedAt = Date.now();
      app.log.debug(
        { operation: 'league-catch-up', event: 'started', leagueId, seasonId },
        'League catch-up started.',
      );
      const { account } = requireSession(db, req, true);
      using publication = acquireWorldLease(directory, 'publication');
      const { finalized, seasonIds } = await runAdminTask({
        kind: 'catch-up',
        directory: publication.directory,
        settings: host.settings(),
        leagueId,
        seasonId,
        cutoff,
      });
      await host.writeActivity(account.username, 'Caught up league', leagueId);
      app.log.debug(
        {
          operation: 'league-catch-up',
          event: 'completed',
          leagueId,
          seasonIds,
          finalized,
          durationMs: Date.now() - startedAt,
        },
        'League catch-up completed.',
      );
      return { finalized };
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
    if (host.simulationsPaused()) conflict('Simulation is paused.');
    return host.exclusive(async () => {
      const startedAt = Date.now();
      app.log.debug(
        { operation: 'league-round-simulation', event: 'started', leagueId, seasonId, slate },
        'League round simulation started.',
      );
      const { account } = requireSession(db, req, true);
      using publication = acquireWorldLease(directory, 'publication');
      const { finalized, leagueName } = await runAdminTask({
        kind: 'round',
        directory: publication.directory,
        settings: host.settings(),
        leagueId,
        seasonId,
        slate,
      });
      await host.writeActivity(account.username, 'Simulated round', `${leagueName} · ${slate}`);
      app.log.debug(
        {
          operation: 'league-round-simulation',
          event: 'completed',
          leagueId,
          seasonId,
          slate,
          finalized,
          durationMs: Date.now() - startedAt,
        },
        'League round simulation completed.',
      );
      return { slate, finalized };
    });
  });
}
