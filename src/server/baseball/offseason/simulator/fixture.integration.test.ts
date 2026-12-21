import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { readSimulatorRun } from './read.ts';
import {
  createSimulatorFixture,
  openSimulatorFixture,
  simulatorStartTime,
  simulatorTraceLimits,
} from './fixture.ts';

let closeFixture: (() => Promise<void>) | undefined;

afterEach(async () => {
  await closeFixture?.();
  closeFixture = undefined;
});

it('captures and collects every club through one ordered writer tick', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-simulator-tick-'));
  const db = openSimulatorFixture(directory, 61);
  const writer = createWriteQueue(join(directory, 'world.sqlite'));
  closeFixture = async () => {
    await writer.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  };

  createSimulatorFixture(db, 'simulator-tick', {
    seed: 61,
    poolSize: 1,
    scenario: 'neutral',
    expiringContracts: 1,
    trace: true,
  });
  await writer.write([{ contractSeasonId: 'continental-1', now: simulatorStartTime }]);
  const due = Number(db.prepare('SELECT next_due FROM offseason_clock WHERE id=1').get()?.next_due);
  const expected = db
    .prepare(
      `SELECT sc.team_id FROM season_clubs sc JOIN club_budgets b ON b.team_id=sc.team_id
       WHERE sc.season_id=? AND b.closed_reason IS NULL ORDER BY sc.team_id`,
    )
    .all('continental-1')
    .map(({ team_id }) => String(team_id));

  await writer.write([
    {
      offseason: {
        kind: 'step',
        now: due,
        diagnostics: { runId: 'simulator-tick', ...simulatorTraceLimits },
      },
    },
  ]);

  const captured = db
    .prepare('SELECT team_id FROM offseason_tick_clubs WHERE tick_id=1 ORDER BY team_id')
    .all()
    .map(({ team_id }) => String(team_id));
  expect(captured).toEqual(expected);
  expect(db.prepare('SELECT state FROM offseason_ticks WHERE id=1').get()?.state).toBe(
    'collecting',
  );
});

it('opens both provisioned standalone leagues into the same market tick', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-simulator-multi-league-'));
  const db = openSimulatorFixture(directory, 62);
  const writer = createWriteQueue(join(directory, 'world.sqlite'));
  closeFixture = async () => {
    await writer.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  };

  const sourceSeasonIds = createSimulatorFixture(db, 'simulator-multi-league', {
    seed: 62,
    poolSize: 1,
    scenario: 'multi-league',
    trace: true,
  });
  expect(sourceSeasonIds).toHaveLength(2);
  await writer.write(
    sourceSeasonIds.map((contractSeasonId) => ({
      contractSeasonId,
      now: simulatorStartTime,
    })),
  );
  const due = Number(db.prepare('SELECT next_due FROM offseason_clock WHERE id=1').get()?.next_due);
  await writer.write([
    {
      offseason: {
        kind: 'step',
        now: due,
        diagnostics: { runId: 'simulator-multi-league', ...simulatorTraceLimits },
      },
    },
  ]);

  const windows = db
    .prepare(`SELECT season_id FROM offseason_tick_windows WHERE tick_id=1 ORDER BY season_id`)
    .all()
    .map(({ season_id }) => String(season_id));
  expect(windows).toEqual([...sourceSeasonIds].sort());
  expect(
    Number(
      db.prepare(`SELECT count(*) AS count FROM offseason_tick_clubs WHERE tick_id=1`).get()?.count,
    ),
  ).toBeGreaterThan(10);
});

it('labels unvisited collector candidates without assigning them a rejection reason', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-simulator-unvisited-'));
  const db = openSimulatorFixture(directory, 64);
  const writer = createWriteQueue(join(directory, 'world.sqlite'));
  closeFixture = async () => {
    await writer.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  };

  const config = {
    seed: 64,
    poolSize: 1,
    scenario: 'neutral' as const,
    expiringContracts: 12,
    trace: true,
  };
  const sourceSeasonIds = createSimulatorFixture(db, 'simulator-unvisited', config);
  await writer.write(
    sourceSeasonIds.map((contractSeasonId) => ({
      contractSeasonId,
      now: simulatorStartTime,
    })),
  );
  const due = Number(db.prepare('SELECT next_due FROM offseason_clock WHERE id=1').get()?.next_due);
  await writer.write([{ offseason: { kind: 'step', now: due } }]);
  await writer.write([
    {
      offseason: {
        kind: 'step',
        now: due,
        diagnostics: { runId: 'simulator-unvisited', ...simulatorTraceLimits },
      },
    },
  ]);

  const run = readSimulatorRun(db, {
    id: 'simulator-unvisited',
    mode: 'run',
    traceEnabled: true,
    config,
    seed: config.seed,
    poolSize: config.poolSize,
    scenario: config.scenario,
    sourceSeasonIds,
    requestedStatus: 'ready',
    transientBlockedReason: null,
  });
  expect(
    run.decisions.some(
      ({ outcome, details }) =>
        outcome === 'not-evaluated' &&
        (details as { collectorInspected?: boolean }).collectorInspected === false,
    ),
  ).toBe(true);
});

it('counts active fixed incumbents and uses extra expiring contracts as an override', () => {
  const baselinePath = mkdtempSync(join(tmpdir(), 'baseball-simulator-fixed-baseline-'));
  const minimumPath = mkdtempSync(join(tmpdir(), 'baseball-simulator-fixed-minimum-'));
  const overridePath = mkdtempSync(join(tmpdir(), 'baseball-simulator-fixed-override-'));
  let baseline: ReturnType<typeof openSimulatorFixture> | undefined;
  let minimum: ReturnType<typeof openSimulatorFixture> | undefined;
  let override: ReturnType<typeof openSimulatorFixture> | undefined;
  try {
    const baselineFixture = createVacancyFixture(baselinePath, 86, 0);
    const minimumFixture = createVacancyFixture(minimumPath, 86, 1);
    const overrideFixture = createVacancyFixture(overridePath, 86, 12);
    baseline = baselineFixture.db;
    minimum = minimumFixture.db;
    override = overrideFixture.db;
    const mobileCount =
      baselineFixture.north.initialRosterSize - baselineFixture.north.fixedRosterCount;

    expect(baselineFixture.north.initialRosterSize).toBe(23);
    expect(mobileCount).toBeGreaterThan(1);
    expect(minimumFixture.north.fixedRosterCount).toBe(baselineFixture.north.fixedRosterCount);
    expect(overrideFixture.north.initialRosterSize).toBe(23);
    expect(overrideFixture.north.fixedRosterCount).toBe(
      baselineFixture.north.fixedRosterCount - (12 - mobileCount),
    );
    expect(
      Number(
        override
          .prepare(
            `SELECT count(*) AS count FROM player_contracts c JOIN player_memberships m
           ON m.player_id=c.player_id AND m.team_id=c.team_id AND m.ended_at IS NULL
           WHERE c.team_id='north-1' AND c.provenance='initial-roster' AND c.status='active'
             AND c.seasons=1`,
          )
          .get()?.count,
      ),
    ).toBe(12);
  } finally {
    baseline?.close();
    minimum?.close();
    override?.close();
    rmSync(baselinePath, { recursive: true, force: true });
    rmSync(minimumPath, { recursive: true, force: true });
    rmSync(overridePath, { recursive: true, force: true });
  }
});

function createVacancyFixture(path: string, seed: number, expiringContracts: number) {
  const db = openSimulatorFixture(path, seed);
  const config = {
    seed,
    poolSize: 1,
    scenario: 'low-budget' as const,
    expiringContracts,
  };
  const runId = `simulator-vacancy-${expiringContracts}`;
  const sourceSeasonIds = createSimulatorFixture(db, runId, config);
  const run = readSimulatorRun(db, {
    id: runId,
    seed,
    poolSize: config.poolSize,
    scenario: config.scenario,
    mode: 'run',
    traceEnabled: false,
    config,
    sourceSeasonIds,
    requestedStatus: 'ready',
    transientBlockedReason: null,
  });
  const north = run.clubs.find(({ id }) => id === 'north-1');
  if (!north) throw new Error('The simulator fixture did not include north-1.');
  return { db, north };
}

it('creates the same roster, contracts and budgets from the same fixture seed', () => {
  const firstPath = mkdtempSync(join(tmpdir(), 'baseball-simulator-seed-a-'));
  const secondPath = mkdtempSync(join(tmpdir(), 'baseball-simulator-seed-b-'));
  let first: ReturnType<typeof openSimulatorFixture> | undefined;
  let second: ReturnType<typeof openSimulatorFixture> | undefined;
  try {
    first = createFixture(firstPath, 73, 'first-run');
    second = createFixture(secondPath, 73, 'second-run');
    expect(fixtureIdentity(second)).toEqual(fixtureIdentity(first));
  } finally {
    first?.close();
    second?.close();
    rmSync(firstPath, { recursive: true, force: true });
    rmSync(secondPath, { recursive: true, force: true });
  }
});

function createFixture(path: string, seed: number, runId: string) {
  const db = openSimulatorFixture(path, seed);
  createSimulatorFixture(db, runId, {
    seed,
    poolSize: 1,
    scenario: 'neutral',
    expiringContracts: 1,
    trace: runId === 'first-run',
  });
  return db;
}

function fixtureIdentity(db: ReturnType<typeof openSimulatorFixture>) {
  const rows = (sql: string) => db.prepare(sql).all();
  const snapshot = {
    termInputs: rows(
      `SELECT p.id,p.role,m.slot,json_extract(p.player,'$.hometown') AS hometown,
         json_extract(p.player,'$.birthplace') AS birthplace,json_extract(p.player,'$.interests') AS interests,
         r.readiness,l.classification,t.city_id AS cityId,c.scene
       FROM players p JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
       JOIN teams t ON t.id=m.team_id JOIN divisions d ON d.id=t.division_id
       JOIN leagues l ON l.id=d.league_id JOIN world_cities c ON c.id=t.city_id
       LEFT JOIN player_readiness r ON r.player_id=p.id ORDER BY p.id`,
    ),
    rosters: rows(
      'SELECT player_id,team_id,role,slot FROM player_memberships WHERE ended_at IS NULL ORDER BY player_id',
    ),
    contracts: rows(
      'SELECT id,player_id,team_id,salary,seasons,start_club_season_ordinal FROM player_contracts ORDER BY id',
    ),
    budgets: rows('SELECT team_id,annual_budget FROM club_budgets ORDER BY team_id'),
  };
  return createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
}
