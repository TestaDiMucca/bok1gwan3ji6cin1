import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { inTransaction, openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague, readSeason, readTeamRoster } from '#server/baseball/league/repository';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { startingCard, fieldingPositions } from '#server/baseball/league/game/starting-card';
import { assignmentGameContext } from '#server/baseball/farms/assignments/game-context';
import { readInjuredList } from '#server/baseball/league/workload/injured-list';
import { openOffseason } from '#server/baseball/offseason/windows/repository';
import { provisionPendingDefaultFarms } from '#server/baseball/farms/provisioning/default-farms';
import { swapFarmPlayers } from '#server/baseball/farms/assignments/movements';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import { gamePlayers } from '#helpers/game-players';
import { capturePlayerSnapshot } from '#server/baseball/offseason/snapshots/player';
import { evaluatePlayer } from '#server/baseball/offseason/evaluation/valuation';
import type { Position } from '#models/exhibition';
import { readDraft, saveDraft } from '#server/application/management/leagues/drafts';
import { publishMonthlyRollover } from '#server/baseball/offseason/windows/monthly-rollover';
import { permitsPositionRemoval } from './coverage.ts';
import { developmentEvidence } from './evidence.ts';
import { resetCurrentSeasons } from '#server/application/management/world/world-maintenance';
import { developPlayers, resetPlayerDevelopment } from './repository.ts';

function snapshot(db: DatabaseSync, season: string) {
  const clubs = db
    .prepare('SELECT team_id FROM season_clubs WHERE season_id=? ORDER BY team_id')
    .all(season);
  let legal = 0;
  const positions: Record<string, number> = {};
  for (const { team_id } of clubs) {
    const team = String(team_id);
    const roster = readTeamRoster(db, team)!;
    for (const p of [...roster.lineup, ...roster.bench])
      for (const position of p.trainedPositions ?? [p.position, ...(p.secondaryPositions ?? [])])
        positions[position] = (positions[position] ?? 0) + 1;
    const context = assignmentGameContext(db, team, 0);
    const card = startingCard(
      { ...roster, injuredList: readInjuredList(db, team) },
      0,
      context.dh,
      context.recent,
      context.workload,
    );
    if (fieldingPositions.every((p) => card.lineup.some((s) => s.position === p))) legal++;
  }
  const readiness = db
    .prepare(
      `SELECT count(*) AS players,avg(r.readiness) AS mean,
    min(r.readiness) AS minimum,max(r.readiness) AS maximum FROM player_readiness r
    JOIN player_memberships m ON m.player_id=r.player_id AND m.ended_at IS NULL
    JOIN season_clubs c ON c.team_id=m.team_id WHERE c.season_id=?`,
    )
    .get(season);
  const usage = db
    .prepare(
      `SELECT sum(coalesce(json_extract(batting,'$.pa'),0)) AS plate_appearances,
    count(DISTINCT player_id) AS players FROM stats_player_totals WHERE season_id=? AND phase='regular'`,
    )
    .get(season);
  return { positions, legal, clubs: clubs.length, readiness, usage };
}

function checkAwardConsumers(
  db: DatabaseSync,
  player: string,
  team: string,
  position: Position,
  legal: boolean,
) {
  const season = readSeason(db, 'continental')!;
  const opponent = db
    .prepare('SELECT team_id FROM season_clubs WHERE season_id=? AND team_id<>? LIMIT 1')
    .get(season.id, team)!;
  const frozen = freezeGame(
    db,
    new Map([[season.id, season]]),
    {
      id: 'development-next',
      seasonId: season.id,
      awaySeasonId: null,
      homeId: team,
      awayId: String(opponent.team_id),
      scheduledAt: null,
      phase: 'regular',
    },
    1,
    undefined,
    { modifiers: false, quirks: false },
  );
  const selected = gamePlayers(frozen.fixture.home).find((p) => p.id === player);
  expect(selected).toBeDefined();
  expect(
    Boolean(
      selected &&
      'trainedPositions' in selected &&
      selected.trainedPositions?.some((p) => p === position),
    ),
  ).toBe(legal);
  const market = capturePlayerSnapshot(db, 'development-market', player, team);
  expect(evaluatePlayer(market, { role: 'lineup', position, classification: 'sun' }).legal).toBe(
    legal,
  );
}

async function followSeason(source: DatabaseSync) {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-development-followup-'));
  try {
    source.prepare('VACUUM INTO ?').run(join(directory, 'world.sqlite'));
    using db = openLeagueDatabase(directory);
    const draft = readDraft(db, 'continental');
    saveDraft(db, 'continental', {
      revision: draft.revision,
      draft: { ...draft.draft, mode: 'constant', openingDate: '' },
    });
    db.exec(
      "UPDATE player_contracts SET seasons=5; UPDATE offseason_windows SET phase='repair',next_due=NULL",
    );
    inTransaction(db, () => publishMonthlyRollover(db, 'continental', 1_800_000_000_000));
    expect(readSeason(db, 'continental')?.id).toBe('continental-2');
    await fastForwardLeague(db, join(directory, 'world.sqlite'), {
      leagueId: 'continental',
      limit: { kind: 'through-slate', slate: 1 },
      signal: new AbortController().signal,
      slatePauseMs: 0,
      differentiation: { modifiers: false, quirks: false },
    });
    return snapshot(db, 'continental-2');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

it('compares seeded season boundaries with development on and off and safely retries and resets', async () => {
  const followup = process.env.PLAYER_DEVELOPMENT_BALANCE === '1';
  for (const seed of [81, 93]) {
    const directory = mkdtempSync(join(tmpdir(), 'baseball-development-'));
    try {
      using db = openLeagueDatabase(directory);
      initializeLeague(db, { seed, preset: 'short', stableCityIds: true, quirkRatings: false });
      db.exec(`UPDATE players SET player=json_remove(player,'$.quirks','$.quirkGeneration','$.pepTalk');
        UPDATE managers SET quirks=NULL; UPDATE world_parks SET quirks='[]';`);
      await fastForwardLeague(db, join(directory, 'world.sqlite'), {
        leagueId: 'continental',
        limit: { kind: 'complete-season' },
        signal: new AbortController().signal,
        slatePauseMs: 0,
        differentiation: { modifiers: false, quirks: false },
      });
      const season = 'continental-1';
      const receipts = db.prepare(
        'SELECT * FROM player_development_receipts WHERE season_id=? ORDER BY player_id',
      );
      const onReceipts = receipts.all(season);
      expect(onReceipts.length).toBeGreaterThan(0);
      const on = snapshot(db, season);
      expect(on.legal).toBe(on.clubs);
      if (followup) console.log('Player development boundary', JSON.stringify({ seed, on }));
      const added = onReceipts.find((row) => row.outcome === 'added');
      expect(added).toBeDefined();
      const awarded = JSON.parse(String(added!.after_positions)) as {
        trainedPositions: Position[];
      };
      const previous = JSON.parse(String(added!.before_positions)) as {
        trainedPositions?: Position[];
        secondaryPositions?: Position[];
        position: Position;
      };
      const position = awarded.trainedPositions.find(
        (p) =>
          ![
            previous.position,
            ...(previous.trainedPositions ?? previous.secondaryPositions ?? []),
          ].includes(p),
      )!;
      const awardTeam = String(JSON.parse(String(added!.evidence)).team);
      const awardPlayer = String(added!.player_id);
      checkAwardConsumers(db, awardPlayer, awardTeam, position, true);
      db.exec('SAVEPOINT assignment_evidence');
      db.prepare(
        'UPDATE player_memberships SET ended_at=1 WHERE player_id=? AND ended_at IS NULL',
      ).run(awardPlayer);
      expect(developmentEvidence(db, season).some((p) => p.id === awardPlayer)).toBe(false);
      db.exec('ROLLBACK TO assignment_evidence; RELEASE assignment_evidence');
      const nextOn = followup ? await followSeason(db) : undefined;
      const historical = db
        .prepare('SELECT game_id,inputs FROM league_game_runs ORDER BY game_id LIMIT 1')
        .get()!;
      const revisions = db.prepare('SELECT id,player,revision FROM players ORDER BY id');
      const committed = revisions.all();
      using reopened = openLeagueDatabase(directory);
      inTransaction(reopened, () => openOffseason(reopened, season, 0));
      expect(revisions.all()).toEqual(committed);
      inTransaction(db, () => {
        developPlayers(db, season, 0);
        openOffseason(db, season, 0);
      });
      expect(revisions.all()).toEqual(committed);
      expect(receipts.all(season)).toEqual(onReceipts);
      inTransaction(db, () => resetPlayerDevelopment(db, [season]));
      const off = snapshot(db, season);
      if (followup) console.log('Player development boundary', JSON.stringify({ seed, off }));
      if (followup) {
        const nextOff = await followSeason(db);
        expect(nextOn!.legal).toBe(nextOn!.clubs);
        expect(nextOff.legal).toBe(nextOff.clubs);
        console.log(
          'Player development follow-up',
          JSON.stringify({ seed, on: nextOn, off: nextOff }),
        );
      }
      checkAwardConsumers(db, awardPlayer, awardTeam, position, false);
      expect(
        db.prepare('SELECT inputs FROM league_game_runs WHERE game_id=?').get(historical.game_id)
          ?.inputs,
      ).toBe(historical.inputs);
      expect(off.legal).toBe(off.clubs);
      expect(off.positions).not.toEqual(on.positions);
      const clubs = new Set(
        db
          .prepare('SELECT team_id FROM season_clubs WHERE season_id=?')
          .all(season)
          .map((row) => String(row.team_id)),
      );
      const ordinaryChange = onReceipts
        .filter((row) => clubs.has(JSON.parse(String(row.evidence)).team))
        .reduce(
          (sum, row) => sum + (row.outcome === 'added' ? 1 : row.outcome === 'removed' ? -1 : 0),
          0,
        );
      const count = (positions: Record<string, number>) =>
        Object.values(positions).reduce((a, b) => a + b, 0);
      expect(count(on.positions) - count(off.positions)).toBe(ordinaryChange);
      expect(off.readiness).toEqual(on.readiness);
      expect(off.usage).toEqual(on.usage);
      expect(receipts.all(season)).toHaveLength(0);
      const beforeFailure = revisions.all();
      db.exec(`CREATE TRIGGER fail_development BEFORE INSERT ON player_development_receipts
        BEGIN SELECT RAISE(ABORT,'test rollback'); END;`);
      expect(() => inTransaction(db, () => developPlayers(db, season, 0))).toThrow('test rollback');
      expect(revisions.all()).toEqual(beforeFailure);
      expect(receipts.all(season)).toHaveLength(0);
      db.exec('DROP TRIGGER fail_development');
      const firstChange = onReceipts.find(
        (row) =>
          row.outcome === 'added' || row.outcome === 'removed' || row.outcome === 'converted',
      )!;
      const later = onReceipts.at(-1)!;
      db.exec(`CREATE TEMP TABLE stale_development(first_id TEXT,target_id TEXT);
        CREATE TEMP TRIGGER change_development_revision AFTER UPDATE OF player ON players
        WHEN NEW.id=(SELECT first_id FROM stale_development)
        BEGIN UPDATE players SET revision=revision+1 WHERE id=(SELECT target_id FROM stale_development); END;`);
      db.prepare('INSERT INTO stale_development VALUES(?,?)').run(
        firstChange.player_id,
        later.player_id,
      );
      inTransaction(db, () => developPlayers(db, season, 0));
      expect(receipts.all(season).find((row) => row.player_id === later.player_id)?.outcome).toBe(
        'skipped',
      );
      db.exec('DROP TRIGGER change_development_revision; DROP TABLE stale_development');
      inTransaction(db, () => resetPlayerDevelopment(db, [season]));
      const team = String(JSON.parse(String(onReceipts[0].evidence)).team);
      const game = db
        .prepare(
          `SELECT r.game_id FROM league_game_runs r JOIN scheduled_games g ON g.id=r.game_id
        WHERE g.home_team_id=? OR g.away_team_id=? LIMIT 1`,
        )
        .get(team, team)!;
      db.prepare("UPDATE league_game_runs SET status='live' WHERE game_id=?").run(game.game_id);
      inTransaction(db, () => developPlayers(db, season, 0));
      expect(
        receipts
          .all(season)
          .filter((row) => JSON.parse(String(row.evidence)).team === team)
          .every((row) => row.outcome === 'skipped'),
      ).toBe(true);
      if (seed === 81) {
        resetCurrentSeasons(db, 1);
        expect(receipts.all(season)).toHaveLength(0);
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
}, 360_000);

it('keeps the only permanent coverage for a defensive position', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const team = 'north-1';
  const players = db
    .prepare("SELECT id,player FROM club_roster WHERE team_id=? AND role='batter'")
    .all(team);
  const shortstop = players.find((row) => JSON.parse(String(row.player)).position === 'SS')!;
  const update = db.prepare('UPDATE players SET player=? WHERE id=?');
  for (const row of players) {
    const player = JSON.parse(String(row.player));
    if (row.id === shortstop.id) {
      player.position = 'LF';
      player.trainedPositions = ['LF', 'SS'];
      player.secondaryPositions = ['SS'];
    } else {
      if (player.position === 'SS') player.position = '2B';
      player.trainedPositions = [
        ...new Set([
          player.position,
          ...(player.trainedPositions ?? player.secondaryPositions ?? []),
        ]),
      ].filter((p) => p !== 'SS' && p !== 'DH');
      player.secondaryPositions = player.trainedPositions.filter(
        (p: string) => p !== player.position,
      );
    }
    update.run(JSON.stringify(player), row.id);
  }
  expect(
    permitsPositionRemoval(
      db,
      team,
      String(shortstop.id),
      {
        position: 'LF',
        trainedPositions: ['LF', 'SS'],
        secondaryPositions: ['SS'],
      },
      0,
    ),
  ).toBe(true);
  expect(
    permitsPositionRemoval(
      db,
      team,
      String(shortstop.id),
      {
        position: 'LF',
        trainedPositions: ['LF'],
        secondaryPositions: [],
      },
      0,
    ),
  ).toBe(false);
});

it('uses ordinary evidence for a committed demotion while the player is on the farm', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-development-farm-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 81, preset: 'short' });
    inTransaction(db, () => {
      while (provisionPendingDefaultFarms(db, { farmLimit: 10, playerBatchSize: 25 })) {
        /* bounded fixture population */
      }
    });
    const run = (limit: Parameters<typeof fastForwardLeague>[2]['limit']) =>
      fastForwardLeague(db, join(directory, 'world.sqlite'), {
        leagueId: 'continental',
        limit,
        signal: new AbortController().signal,
        slatePauseMs: 0,
      });
    await run({ kind: 'through-slate', slate: 6 });
    const pair = db
      .prepare(
        `SELECT p.id,p.team_id AS parent,p.slot AS parent_slot,
      f.id AS farm_player,f.team_id AS farm,f.slot AS farm_slot
      FROM stats_player_totals s JOIN club_roster p ON p.id=s.player_id AND p.team_id=s.team_id
      JOIN club_farm_links l ON l.parent_team_id=p.team_id AND l.active=1
      JOIN club_roster f ON f.team_id=l.farm_team_id AND f.role='batter'
      WHERE s.season_id='continental-1' AND s.phase='regular' AND p.role='batter'
        AND json_extract(s.batting,'$.pa')>=20
        AND json_extract(p.player,'$.position')=json_extract(f.player,'$.position')
      ORDER BY p.id,f.slot LIMIT 1`,
      )
      .get()!;
    expect(pair).toBeDefined();
    const move = (
      id: string,
      from: string,
      to: string,
      slot: number,
      reason: 'demotion' | 'callup',
    ) => ({
      playerId: id,
      fromTeamId: from,
      toTeamId: to,
      slot,
      reason,
      expectedPlayerRevision: Number(
        db.prepare('SELECT revision FROM players WHERE id=?').get(id)?.revision,
      ),
      expectedFromTeamRevision: Number(
        db.prepare('SELECT revision FROM teams WHERE id=?').get(from)?.revision,
      ),
      expectedToTeamRevision: Number(
        db.prepare('SELECT revision FROM teams WHERE id=?').get(to)?.revision,
      ),
    });
    swapFarmPlayers(
      db,
      'development-demotion',
      move(
        String(pair.id),
        String(pair.parent),
        String(pair.farm),
        Number(pair.farm_slot),
        'demotion',
      ),
      move(
        String(pair.farm_player),
        String(pair.farm),
        String(pair.parent),
        Number(pair.parent_slot),
        'callup',
      ),
    );
    expect(
      db.prepare('SELECT source_season_id FROM farm_move_receipts WHERE player_id=?').get(pair.id),
    ).toEqual({ source_season_id: 'continental-1' });
    await run({ kind: 'complete-season' });
    const result = db
      .prepare('SELECT evidence FROM player_development_receipts WHERE season_id=? AND player_id=?')
      .get('continental-1', pair.id);
    expect(result).toBeDefined();
    const evidence = JSON.parse(String(result!.evidence));
    expect(evidence.demotion).toBe('development-demotion');
    expect(evidence.plateAppearances).toBeGreaterThanOrEqual(20);
    expect(evidence.team).toBe(pair.farm);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 180_000);
