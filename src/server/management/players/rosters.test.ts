import { expect, it } from 'vitest';
import { initializeLeague, readTeam } from '#server/league/repository';
import { openLeagueDatabase } from '#server/storage/database';
import { readTemporaryEvents } from '#server/temporary-events/repository';
import { placeOnInjuredList } from '#server/league/workload/injured-list';
import { managedPlayers, reorderRoster } from './rosters.ts';
import { managedTeam } from '#server/management/leagues/clubs';

it('records the latest roster promotions and demotions for team-view rows', () => {
  using database = openLeagueDatabase();
  initializeLeague(database, { seed: 2000, preset: 'short' });
  expect(database.prepare('SELECT count(*) AS count FROM temporary_events').get()?.count).toBe(0);
  const team = database
    .prepare(
      `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id
       WHERE d.league_id='continental' ORDER BY t.ordinal LIMIT 1`,
    )
    .get();
  const teamId = String(team!.id);
  const initialRoster = managedPlayers(database, teamId);
  const batters = initialRoster.filter(({ role }) => role === 'batter');
  const pitchers = initialRoster.filter(({ role }) => role === 'pitcher');
  const startingBatters = batters.filter(({ slot }) => slot <= 9);
  const bench = batters.filter(({ slot }) => slot > 9);
  const promotedBatter = bench.find(
    ({ profile }) => profile.position === startingBatters[0].profile.position,
  )!;
  const startingPitchers = pitchers.filter(({ slot }) => slot <= 5);
  const bullpen = pitchers.filter(({ slot }) => slot > 5);
  const firstLineup = [promotedBatter.id, ...startingBatters.slice(1).map(({ id }) => id)];
  const firstRotation = [bullpen[0].id, ...startingPitchers.slice(1).map(({ id }) => id)];
  const reorder = (lineup: string[], rotation: string[], now: number) =>
    reorderRoster(
      database,
      teamId,
      { revision: managedTeam(database, teamId).revision, lineup, rotation },
      now,
    );

  reorder(firstLineup, firstRotation, 1_000);
  let detail = readTeam(database, teamId, 'continental', undefined, 1_000)!;
  expect(
    detail.lineup.find(({ id }) => id === promotedBatter.id)?.temporaryEvents?.[0],
  ).toMatchObject({
    eventType: 'roster-move',
    metadata: {
      direction: 'up',
      fromSection: 'bench',
      toSection: 'lineup',
      move: 'lineupPromotion',
    },
  });
  expect(
    detail.bench.find(({ id }) => id === startingBatters[0].id)?.temporaryEvents?.[0],
  ).toMatchObject({
    eventType: 'roster-move',
    metadata: {
      direction: 'down',
      fromSection: 'lineup',
      toSection: 'bench',
      move: 'lineupDemotion',
    },
  });
  expect(
    detail.rotation.find(({ id }) => id === bullpen[0].id)?.temporaryEvents?.[0],
  ).toMatchObject({
    eventType: 'roster-move',
    metadata: { move: 'rotationPromotion', toSection: 'rotation' },
  });
  expect(
    detail.bullpen.find(({ id }) => id === startingPitchers[0].id)?.temporaryEvents?.[0],
  ).toMatchObject({
    eventType: 'roster-move',
    metadata: { move: 'rotationDemotion', toSection: 'bullpen' },
  });

  const firstOrder = managedPlayers(database, teamId)
    .filter(({ role, slot }) => role === 'batter' && slot <= 9)
    .map(({ id }) => id);
  const rotationOrder = managedPlayers(database, teamId)
    .filter(({ role, slot }) => role === 'pitcher' && slot <= 5)
    .map(({ id }) => id);
  reorder([firstOrder[1], firstOrder[0], ...firstOrder.slice(2)], rotationOrder, 1_500);
  detail = readTeam(database, teamId, 'continental', undefined, 1_500)!;
  expect(detail.lineup.find(({ id }) => id === firstOrder[1])?.temporaryEvents?.[0]).toMatchObject({
    metadata: { direction: 'up', move: 'orderUp', toSection: 'lineup' },
  });
  expect(detail.lineup.find(({ id }) => id === firstOrder[0])?.temporaryEvents?.[0]).toMatchObject({
    metadata: { direction: 'down', move: 'orderDown', toSection: 'lineup' },
  });

  const current = managedPlayers(database, teamId);
  const currentBatters = current
    .filter(({ role, slot }) => role === 'batter' && slot <= 9)
    .map(({ id }) => id);
  const currentPitchers = current
    .filter(({ role, slot }) => role === 'pitcher' && slot <= 5)
    .map(({ id }) => id);
  reorder(
    [startingBatters[0].id, ...currentBatters.filter((id) => id !== promotedBatter.id)],
    [startingPitchers[0].id, ...currentPitchers.slice(1)],
    2_000,
  );
  detail = readTeam(database, teamId, 'continental', undefined, 2_000)!;
  expect(
    detail.lineup.find(({ id }) => id === startingBatters[0].id)?.temporaryEvents?.[0],
  ).toMatchObject({
    metadata: {
      direction: 'up',
      move: 'lineupPromotion',
      fromSection: 'bench',
      toSection: 'lineup',
    },
  });
  expect(
    readTemporaryEvents(database, 'team', teamId, 'player', 2_000).get(startingBatters[0].id),
  ).toHaveLength(1);

  placeOnInjuredList(database, startingBatters[0].id, 3);
  detail = readTeam(database, teamId)!;
  expect(
    detail.injuredList?.find(({ id }) => id === startingBatters[0].id)?.temporaryEvents?.[0],
  ).toMatchObject({
    eventType: 'roster-move',
    metadata: {
      direction: 'down',
      fromSection: 'lineup',
      toSection: 'injuredList',
      move: 'injuredList',
    },
  });
});
