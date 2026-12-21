import { expect, it } from 'vitest';
import { initializeLeague, readTeam } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { readTemporaryEvents } from '#server/world/temporary-events/repository';
import { placeOnInjuredList } from '#server/baseball/league/workload/injured-list';
import { managedPlayers, reorderRoster, validateActiveRoster } from './rosters.ts';
import { managedTeam } from '#server/application/management/leagues/clubs';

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

it('marks players moved up into the manager working order in the team view', () => {
  using database = openLeagueDatabase();
  initializeLeague(database, { seed: 2000, preset: 'short' });
  const teamId = 'north-1';
  const detail = readTeam(database, teamId)!;
  const promotedBatter = detail.bench.find(
    ({ position }) => position === detail.lineup[0].position,
  )!;
  const promotedPitcher = detail.bullpen[0];
  const movedUpPitcher = detail.rotation.at(-1)!;
  const seasonId = database
    .prepare(
      `SELECT sc.season_id FROM season_clubs sc JOIN seasons s ON s.id=sc.season_id
       WHERE sc.team_id=? ORDER BY s.number DESC LIMIT 1`,
    )
    .get(teamId)?.season_id;
  if (typeof seasonId !== 'string') throw new Error('The test team has no season.');
  const plan = {
    version: 1,
    baseline: JSON.stringify([
      detail.lineup.map(({ id, position }) => [id, position]),
      detail.rotation.map(({ id }) => id),
    ]),
    managerId: detail.manager?.id ?? null,
    managerRevision: detail.manager?.revision ?? 0,
    completedGames: 0,
    lineup: [
      { id: promotedBatter.id, position: detail.lineup[0].position },
      ...detail.lineup.slice(1).map(({ id, position }) => ({ id, position })),
    ],
    rotation: [
      movedUpPitcher.id,
      promotedPitcher.id,
      ...detail.rotation.slice(1, -1).map(({ id }) => id),
    ],
    nextDue: [
      movedUpPitcher.id,
      promotedPitcher.id,
      ...detail.rotation.slice(1, -1).map(({ id }) => id),
    ],
    changedAt: {},
  };
  database
    .prepare('INSERT INTO manager_working_plans(season_id,team_id,plan) VALUES(?,?,?)')
    .run(seasonId, teamId, JSON.stringify(plan));

  const working = readTeam(database, teamId)!;
  expect(working.lineup[0]).toMatchObject({
    id: promotedBatter.id,
    rosterMovement: {
      direction: 'up',
      fromSection: 'bench',
      toSection: 'lineup',
      move: 'lineupPromotion',
    },
  });
  expect(working.rotation[0]).toMatchObject({
    id: movedUpPitcher.id,
    rosterMovement: {
      direction: 'up',
      fromSection: 'rotation',
      toSection: 'rotation',
      move: 'rotationUp',
    },
  });
  expect(working.rotation[1]).toMatchObject({
    id: promotedPitcher.id,
    rosterMovement: {
      direction: 'up',
      fromSection: 'bullpen',
      toSection: 'rotation',
      move: 'rotationPromotion',
    },
  });
  expect(working.rotation[2]).toMatchObject({
    id: detail.rotation[1].id,
    rosterMovement: {
      direction: 'down',
      fromSection: 'rotation',
      toSection: 'rotation',
      move: 'rotationDown',
    },
  });
  expect(working.bullpen[0]).toMatchObject({
    id: detail.rotation[0].id,
    rosterMovement: {
      direction: 'down',
      fromSection: 'rotation',
      toSection: 'bullpen',
      move: 'rotationDemotion',
    },
  });
  expect(working.bench.find(({ id }) => id === detail.lineup[0].id)).toMatchObject({
    rosterMovement: {
      direction: 'down',
      fromSection: 'lineup',
      toSection: 'bench',
      move: 'lineupDemotion',
    },
  });
});

it('accepts a no-DH lineup with all field positions and one repeated position', () => {
  using database = openLeagueDatabase();
  initializeLeague(database, { seed: 2000, preset: 'short' });
  const teamId = 'north-1';
  const lineup = managedPlayers(database, teamId)
    .filter(({ role, slot }) => role === 'batter' && slot <= 9)
    .sort((a, b) => a.slot - b.slot);
  const fieldPositions = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];
  const assignPosition = database.prepare(
    "UPDATE players SET player=json_set(player,'$.position',?) WHERE id=?",
  );
  lineup.forEach((player, index) =>
    assignPosition.run(index < fieldPositions.length ? fieldPositions[index] : '1B', player.id),
  );
  expect(() => validateActiveRoster(database, teamId)).not.toThrow();

  assignPosition.run('1B', lineup[7].id);
  expect(() => validateActiveRoster(database, teamId)).toThrow();
});
