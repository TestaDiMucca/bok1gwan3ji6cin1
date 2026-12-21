import type { DatabaseSync } from 'node:sqlite';
import { activity } from '#server/application/management/accounts';
import { conflict, invalid, object } from '#server/application/management/errors';
import { managedLeague, playbackSeasonGroup } from './drafts.ts';
import { readSeason } from '#server/baseball/league/repository';

export function editLeaguePlayback(db: DatabaseSync, id: string, input: unknown, actor: string) {
  const { seasonId, paused } = object(input);
  if (typeof paused !== 'boolean') invalid('Choose whether to pause or resume.');
  const league = managedLeague(db, id);
  const seasons = playbackSeasonGroup(db, readSeason(db, league.id));
  if (!league.playback || league.playback.seasonId !== seasonId || !seasons)
    conflict('Only an active season or interleague pair can be paused.');
  db.prepare(
    `UPDATE seasons SET playback_paused=? WHERE id IN (${seasons.map(() => '?').join(',')})`,
  ).run(Number(paused), ...seasons.map(({ id }) => id));
  activity(db, actor, paused ? 'Paused season playback' : 'Resumed season playback', league.name);
  return { league: managedLeague(db, id), pauseSeasonId: paused ? league.playback.seasonId : null };
}
