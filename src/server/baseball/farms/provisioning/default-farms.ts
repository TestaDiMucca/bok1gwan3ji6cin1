import { fillPortraitDefaults } from '#server/application/management/portraits';
import { ensureUmpirePool } from '#server/baseball/umpires/crews';
import { farmClassBelow, farmRosterPolicy } from '#data/farm-policy';
import type { LeagueClass } from '#models/league/classification';
import type { PlayerOrigin } from '#models/birthplace';
import { generateRoster } from '#server/world/seeding/players/roster';
import { initializeReadiness } from '#server/baseball/players/readiness/repository';
import {
  bootstrapAutomaticFarmFunding,
  readClubSeasonAllocation,
} from '#server/baseball/offseason/finance/funding';
import { signingOrdinal } from '#server/baseball/offseason/finance/ordinals';
import { committedSalary } from '#server/baseball/offseason/finance/ledger';
import { inTransaction } from '#server/infrastructure/storage/database';
import { conflict, missing } from '#server/application/management/errors';
import { randomFor } from '#helpers/generation/selection';
import type { DatabaseSync } from 'node:sqlite';
import {
  destinationEcosystem,
  setPlayerEcosystems,
  validateAssignmentEcosystems,
} from '#server/baseball/players/ecosystems';
import { validateFarmLinks } from '#server/baseball/farms/affiliations/policy';
import { refreshPlayerDirectoryKeys } from '#server/baseball/players/directory-index';
import { initializePlayerCivicFavorites } from '#server/world/civic/player-favorites';

const targetCount = farmRosterPolicy.targets.batter + farmRosterPolicy.targets.pitcher;

export function provisionPendingDefaultFarms(
  db: DatabaseSync,
  options: {
    readonly farmLimit?: number;
    readonly playerBatchSize?: number;
    readonly now?: number;
  } = {},
) {
  const farmLimit = Math.max(1, Math.min(options.farmLimit ?? 10, 50));
  const playerBatchSize = Math.max(1, Math.min(options.playerBatchSize ?? 5, targetCount));
  const parents = db
    .prepare(
      `SELECT p.parent_team_id AS parentTeamId FROM farm_provisioning p
       WHERE p.status IN ('pending','provisioning') ORDER BY p.parent_team_id LIMIT ?`,
    )
    .all(farmLimit);
  let changed = 0;
  for (const { parentTeamId } of parents)
    changed += provisionFarmBatch(db, String(parentTeamId), playerBatchSize, options.now) ? 1 : 0;
  return changed;
}

export function runDefaultFarmProvisioningBatch(db: DatabaseSync, now = Date.now()) {
  if (provisionPendingDefaultFarms(db, { farmLimit: 1, playerBatchSize: 5, now })) return true;
  const parent = db
    .prepare(
      `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
       WHERE l.competition_kind='ordinary' AND l.archived=0 AND l.classification IN ('sun','earth')
       AND NOT EXISTS(SELECT 1 FROM club_budgets b WHERE b.team_id=t.id AND b.closed_reason IS NOT NULL)
       AND NOT EXISTS(SELECT 1 FROM club_farm_links f WHERE f.parent_team_id=t.id AND f.kind='automatic')
       AND NOT EXISTS(SELECT 1 FROM club_farm_links f WHERE f.parent_team_id=t.id AND f.kind='explicit' AND f.active=1)
       ORDER BY t.id LIMIT 1`,
    )
    .get();
  if (!parent) return false;
  ensureDefaultFarm(db, String(parent.id), now);
  return true;
}

export function hasDefaultFarmProvisioningWork(db: DatabaseSync) {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM farm_provisioning WHERE status IN ('pending','provisioning')
         UNION ALL
         SELECT 1 FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
         WHERE l.competition_kind='ordinary' AND l.archived=0 AND l.classification IN ('sun','earth')
         AND NOT EXISTS(SELECT 1 FROM club_budgets b WHERE b.team_id=t.id AND b.closed_reason IS NOT NULL)
         AND NOT EXISTS(SELECT 1 FROM club_farm_links f WHERE f.parent_team_id=t.id AND f.kind='automatic')
         AND NOT EXISTS(SELECT 1 FROM club_farm_links f WHERE f.parent_team_id=t.id AND f.kind='explicit' AND f.active=1)
         LIMIT 1`,
      )
      .get(),
  );
}

export function ensureDefaultFarm(
  db: DatabaseSync,
  parentTeamId: string,
  now = Date.now(),
): string {
  if (!db.isTransaction) return inTransaction(db, () => ensureDefaultFarm(db, parentTeamId, now));
  const parent = db
    .prepare(
      `SELECT t.id,t.name,t.location,t.abbreviation,t.style,t.time_zone,t.city_id,
         t.primary_color,t.secondary_color,t.park_id,t.motto,t.cap_style,t.jersey_style,
         l.classification,l.competition_kind,l.archived
       FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
       WHERE t.id=?`,
    )
    .get(parentTeamId);
  if (!parent) missing('Parent club not found.');
  if (
    db
      .prepare('SELECT 1 FROM club_budgets WHERE team_id=? AND closed_reason IS NOT NULL')
      .get(parentTeamId)
  )
    conflict('A closed club cannot have a farm.');
  const classification = String(parent.classification) as LeagueClass;
  const farmClass = farmClassBelow[classification];
  if (parent.competition_kind !== 'ordinary' || parent.archived || !farmClass)
    conflict('Only ordinary Sun and Earth clubs can have an automatic farm.');
  const activeExplicit = db
    .prepare(
      "SELECT farm_team_id AS farmTeamId FROM club_farm_links WHERE parent_team_id=? AND kind='explicit' AND active=1",
    )
    .get(parentTeamId);
  if (activeExplicit) return String(activeExplicit.farmTeamId);

  const farmTeamId = `farm:${parentTeamId}`;
  const existing = db
    .prepare('SELECT kind,active FROM club_farm_links WHERE parent_team_id=? AND farm_team_id=?')
    .get(parentTeamId, farmTeamId);
  const perform = () => {
    createFarmPool(db, farmClass);
    if (!db.prepare('SELECT 1 FROM teams WHERE id=?').get(farmTeamId)) {
      const divisionId = `__farm_division__${farmClass}`;
      const ordinal = Number(
        db
          .prepare('SELECT coalesce(max(ordinal),0)+1 AS next FROM teams WHERE division_id=?')
          .get(divisionId)?.next,
      );
      const suffix = Math.floor(
        randomFor(farmRosterPolicy.bootstrapSeed, `abbreviation/${parentTeamId}`)() * 1_000_000,
      )
        .toString(36)
        .toUpperCase();
      let abbreviation = `F${farmClass[0].toUpperCase()}${suffix}`;
      let collision = 1;
      while (db.prepare('SELECT 1 FROM teams WHERE abbreviation=?').get(abbreviation))
        abbreviation = `F${farmClass[0].toUpperCase()}${suffix}${collision++}`;
      db.prepare(
        `INSERT INTO teams(id,division_id,ordinal,name,location,abbreviation,style,time_zone,
         city_id,primary_color,secondary_color,park_id,motto,cap_style,jersey_style)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        farmTeamId,
        divisionId,
        ordinal,
        `${String(parent.name)} Farm`,
        parent.location,
        abbreviation,
        parent.style,
        parent.time_zone,
        parent.city_id,
        parent.primary_color,
        parent.secondary_color,
        parent.park_id,
        parent.motto,
        parent.cap_style,
        parent.jersey_style,
      );
    }
    const actualFarm = db
      .prepare(
        `SELECT l.competition_kind AS competitionKind,l.classification,l.archived
         FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
         WHERE t.id=?`,
      )
      .get(farmTeamId);
    if (
      !actualFarm ||
      actualFarm.competitionKind !== 'farm' ||
      actualFarm.classification !== farmClass ||
      !actualFarm.archived
    )
      conflict('The stable farm team identity is already in use.');
    if (existing?.kind === 'automatic') {
      db.prepare(
        `UPDATE club_farm_links SET active=1,revision=revision+1 WHERE parent_team_id=? AND kind='automatic'`,
      ).run(parentTeamId);
    } else {
      db.prepare(
        `INSERT INTO club_farm_links(parent_team_id,farm_team_id,kind,active) VALUES(?,?,'automatic',1)
         ON CONFLICT(parent_team_id,farm_team_id) DO UPDATE SET kind='automatic',active=1,revision=revision+1`,
      ).run(parentTeamId, farmTeamId);
    }
    db.prepare(
      `INSERT INTO farm_provisioning(parent_team_id,farm_team_id,status,required_players)
       VALUES(?,?,'pending',?) ON CONFLICT(parent_team_id) DO NOTHING`,
    ).run(parentTeamId, farmTeamId, targetCount);
    db.prepare(
      `UPDATE farm_provisioning SET farm_team_id=?,status=CASE WHEN status='ready' THEN status ELSE 'pending' END,
       blocked_reason=NULL,revision=revision+1 WHERE parent_team_id=?`,
    ).run(farmTeamId, parentTeamId);
    return farmTeamId;
  };
  const id = db.isTransaction ? perform() : inTransaction(db, perform);
  if (!existing?.active) provisionFarmBatch(db, parentTeamId, targetCount, now);
  return id;
}

export function replaceAutomaticFarmWithAffiliate(
  db: DatabaseSync,
  parentTeamId: string,
  affiliateTeamId: string,
  expectedRevision?: number,
) {
  return inTransaction(db, () => {
    if (
      expectedRevision !== undefined &&
      db.prepare('SELECT revision FROM teams WHERE id=?').get(parentTeamId)?.revision !==
        expectedRevision
    )
      conflict();
    const parent = clubClassAndStatus(db, parentTeamId);
    const child = clubClassAndStatus(db, affiliateTeamId);
    if (!parent || !child) missing('Farm club not found.');
    const farmClass = farmClassBelow[parent.classification];
    if (
      parent.competitionKind !== 'ordinary' ||
      parent.archived ||
      child.archived ||
      !farmClass ||
      child.classification !== farmClass ||
      child.competitionKind !== 'ordinary'
    )
      conflict('Choose an ordinary club exactly one class below the parent.');
    if (
      db
        .prepare(
          "SELECT 1 FROM club_farm_links WHERE parent_team_id=? AND kind='explicit' AND active=1",
        )
        .get(parentTeamId)
    )
      conflict('Remove the current explicit affiliate before assigning another one.');
    if (
      db
        .prepare(
          `SELECT 1 FROM scheduled_games g JOIN league_game_runs r ON r.game_id=g.id
         WHERE r.status='live' AND (g.home_team_id IN (?,?,?) OR g.away_team_id IN (?,?,?)) LIMIT 1`,
        )
        .get(
          parentTeamId,
          affiliateTeamId,
          `farm:${parentTeamId}`,
          parentTeamId,
          affiliateTeamId,
          `farm:${parentTeamId}`,
        )
    )
      conflict('Finish the current farm game before replacing the automatic farm.');
    const links = db
      .prepare(
        'SELECT parent_team_id AS parentTeamId,farm_team_id AS farmTeamId,kind,active FROM club_farm_links',
      )
      .all()
      .map((row) => ({
        parentTeamId: String(row.parentTeamId),
        farmTeamId: String(row.farmTeamId),
        kind: row.kind as 'automatic' | 'explicit',
        active: Boolean(row.active),
      }));
    const clubs = db
      .prepare(
        `SELECT t.id,l.classification,l.archived,l.competition_kind AS competitionKind FROM teams t JOIN divisions d ON d.id=t.division_id
         JOIN leagues l ON l.id=d.league_id`,
      )
      .all()
      .map((row) => ({
        id: String(row.id),
        worldKey: 'current-database',
        classification: String(row.classification) as LeagueClass,
        archived: Boolean(row.archived),
        competitionKind: String(row.competitionKind) as 'ordinary' | 'farm',
      }));
    const proposed = links
      .filter((link) => !(link.parentTeamId === parentTeamId && link.active))
      .concat({ parentTeamId, farmTeamId: affiliateTeamId, kind: 'explicit', active: true });
    validateFarmLinks(clubs, proposed);

    db.prepare(
      "UPDATE club_farm_links SET active=0,revision=revision+1 WHERE parent_team_id=? AND kind='automatic' AND active=1",
    ).run(parentTeamId);
    db.prepare(
      `INSERT INTO club_farm_links(parent_team_id,farm_team_id,kind,active) VALUES(?,?,'explicit',1)
       ON CONFLICT(parent_team_id,farm_team_id) DO UPDATE SET kind='explicit',active=1,revision=revision+1`,
    ).run(parentTeamId, affiliateTeamId);
    validateAssignmentEcosystems(db);
    const defaultFarmId = `farm:${parentTeamId}`;
    db.prepare(
      `UPDATE farm_provisioning SET status='blocked',blocked_reason='Inactive reserve farm',revision=revision+1
       WHERE parent_team_id=? AND farm_team_id=? AND status IN ('pending','provisioning')`,
    ).run(parentTeamId, defaultFarmId);
    db.prepare('UPDATE teams SET revision=revision+1 WHERE id IN (?,?)').run(
      parentTeamId,
      affiliateTeamId,
    );
    if (db.prepare('SELECT 1 FROM teams WHERE id=?').get(defaultFarmId))
      db.prepare('UPDATE teams SET revision=revision+1 WHERE id=?').run(defaultFarmId);
    return {
      parentTeamId,
      affiliateTeamId,
      inactiveFarmTeamId: db.prepare('SELECT 1 FROM teams WHERE id=?').get(defaultFarmId)
        ? defaultFarmId
        : null,
    };
  });
}

export function removeExplicitFarmAffiliate(
  db: DatabaseSync,
  parentTeamId: string,
  now = Date.now(),
  expectedRevision?: number,
) {
  return inTransaction(db, () => {
    if (
      expectedRevision !== undefined &&
      db.prepare('SELECT revision FROM teams WHERE id=?').get(parentTeamId)?.revision !==
        expectedRevision
    )
      conflict();
    const link = db
      .prepare(
        'SELECT farm_team_id AS farmTeamId,kind FROM club_farm_links WHERE parent_team_id=? AND active=1',
      )
      .get(parentTeamId);
    if (!link || link.kind !== 'explicit') conflict('This club has no explicit farm affiliate.');
    const affiliateTeamId = String(link.farmTeamId);
    if (
      db
        .prepare(
          `SELECT 1 FROM scheduled_games g JOIN league_game_runs r ON r.game_id=g.id
         WHERE r.status='live' AND (g.home_team_id IN (?,?) OR g.away_team_id IN (?,?)) LIMIT 1`,
        )
        .get(parentTeamId, affiliateTeamId, parentTeamId, affiliateTeamId)
    )
      conflict('Finish current games before removing the explicit affiliate.');
    if (
      db
        .prepare(
          `SELECT 1 FROM player_contracts c JOIN player_memberships m ON m.player_id=c.player_id AND m.ended_at IS NULL
         WHERE c.status='active' AND ((c.team_id=? AND m.team_id=?) OR (c.team_id=? AND m.team_id=?)) LIMIT 1`,
        )
        .get(parentTeamId, affiliateTeamId, affiliateTeamId, parentTeamId)
    )
      conflict(
        'Move cross assigned players inside their contract owner’s organization before detaching.',
      );
    db.prepare(
      "UPDATE club_farm_links SET active=0,revision=revision+1 WHERE parent_team_id=? AND kind='explicit' AND active=1",
    ).run(parentTeamId);
    const farmTeamId = ensureDefaultFarm(db, parentTeamId, now);
    validateAssignmentEcosystems(db);
    db.prepare('UPDATE teams SET revision=revision+1 WHERE id IN (?,?)').run(
      parentTeamId,
      farmTeamId,
    );
    return farmTeamId;
  });
}

function provisionFarmBatch(
  db: DatabaseSync,
  parentTeamId: string,
  batchSize: number,
  now = Date.now(),
): boolean {
  if (!db.isTransaction)
    return inTransaction(db, () => provisionFarmBatch(db, parentTeamId, batchSize, now));
  const state = db
    .prepare(
      `SELECT p.farm_team_id AS farmTeamId,p.status,p.next_player AS nextPlayer,
         p.required_players AS requiredPlayers,t.style,t.city_id AS cityId,l.classification
       FROM farm_provisioning p JOIN teams t ON t.id=p.farm_team_id
       JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
       WHERE p.parent_team_id=?`,
    )
    .get(parentTeamId);
  if (!state || state.status === 'ready' || state.status === 'blocked') return false;
  const start = Number(state.nextPlayer);
  const end = Math.min(Number(state.requiredPlayers), start + batchSize);
  if (start === 0 && !bootstrapAutomaticFarmFunding(db, parentTeamId, now)) {
    db.prepare(
      `UPDATE farm_provisioning SET status='blocked',blocked_reason='Manual funding does not include the farm allowance',revision=revision+1
       WHERE parent_team_id=?`,
    ).run(parentTeamId);
    return true;
  }
  const ordinal = signingOrdinal(db, parentTeamId);
  const budget =
    readClubSeasonAllocation(db, parentTeamId, ordinal)?.annualBudget ??
    Number(
      db.prepare('SELECT annual_budget FROM club_budgets WHERE team_id=?').get(parentTeamId)
        ?.annual_budget,
    );
  const nextFarmPayroll = (end - start) * farmRosterPolicy.minimumSalary;
  if (
    !Number.isSafeInteger(budget) ||
    budget < 1 ||
    committedSalary(db, parentTeamId, ordinal) + nextFarmPayroll > budget
  ) {
    db.prepare(
      `UPDATE farm_provisioning SET status='blocked',blocked_reason='Current obligations use the farm allowance',revision=revision+1
       WHERE parent_team_id=?`,
    ).run(parentTeamId);
    return true;
  }
  const persist = () => {
    db.prepare(
      `UPDATE farm_provisioning SET status='provisioning',blocked_reason=NULL WHERE parent_team_id=?`,
    ).run(parentTeamId);
    const seed = Math.floor(
      randomFor(farmRosterPolicy.bootstrapSeed, `roster/${parentTeamId}`)() * 0x1_0000_0000,
    );
    const origin: PlayerOrigin | undefined = state.cityId
      ? {
          locale: 'en',
          birthplace: { kind: 'city', cityId: String(state.cityId) },
          hometown: String(state.cityId),
        }
      : undefined;
    const roster = generateRoster({
      teamId: String(state.farmTeamId),
      seed,
      style: state.style as Parameters<typeof generateRoster>[0]['style'],
      originFor: () => origin,
      ecosystem: db.prepare("SELECT 1 FROM sqlite_schema WHERE name='team_ecosystems'").get()
        ? destinationEcosystem(db, parentTeamId)
        : 'men',
    });
    const players = [
      ...roster.lineup.map((player, index) => ({
        player,
        role: 'batter' as const,
        slot: index + 1,
      })),
      ...roster.bench.map((player, index) => ({
        player,
        role: 'batter' as const,
        slot: index + 10,
      })),
      ...roster.rotation.map((player, index) => ({
        player,
        role: 'pitcher' as const,
        slot: index + 1,
      })),
      ...roster.bullpen.map((player, index) => ({
        player,
        role: 'pitcher' as const,
        slot: index + 6,
      })),
    ];
    for (const entry of players.slice(start, end)) {
      const profile = {
        ...entry.player,
        birthplace: origin?.birthplace,
        hometown: origin?.hometown,
      };
      fillPortraitDefaults(entry.player.id, profile);
      db.prepare(`INSERT INTO players(id,role,player,public_known) VALUES(?,?,?,0)`).run(
        entry.player.id,
        entry.role,
        JSON.stringify(profile),
      );
      if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='player_ecosystems'").get())
        setPlayerEcosystems(db, entry.player.id, [
          destinationEcosystem(db, String(state.farmTeamId)),
        ]);
      refreshPlayerDirectoryKeys(db, entry.player.id, entry.role, profile);
      db.prepare(
        `INSERT INTO player_memberships(player_id,team_id,role,slot,started_at)
         VALUES(?,?,?,?,?)`,
      ).run(entry.player.id, state.farmTeamId, entry.role, entry.slot, now);
      const contractId = `farm-initial/${parentTeamId}/${entry.player.id}`;
      db.prepare(
        `INSERT INTO player_contracts(id,player_id,team_id,salary,seasons,
          start_club_season_ordinal,status,policy_version,provenance)
         VALUES(?,?,?, ?,1,?,'active','farm-bootstrap-v1','farm-provisioning')`,
      ).run(contractId, entry.player.id, parentTeamId, farmRosterPolicy.minimumSalary, ordinal);
      initializeReadiness(
        db,
        entry.player.id,
        state.classification as LeagueClass,
        false,
        contractId,
      );
    }
    initializePlayerCivicFavorites(
      db,
      players.slice(start, end).map(({ player }) => player.id),
    );
    db.prepare(
      `UPDATE farm_provisioning SET completed_players=min(required_players,completed_players+?),
       next_player=?,status=?,revision=revision+1 WHERE parent_team_id=?`,
    ).run(
      end - start,
      end,
      end === Number(state.requiredPlayers) ? 'ready' : 'provisioning',
      parentTeamId,
    );
    return true;
  };
  return db.isTransaction ? persist() : inTransaction(db, persist);
}

function createFarmPool(db: DatabaseSync, leagueClass: LeagueClass) {
  const leagueId = `__farm_pool__${leagueClass}`;
  const divisionId = `__farm_division__${leagueClass}`;
  db.prepare(
    `INSERT OR IGNORE INTO leagues(id,name,accent,color,classification,motto,class_locked,archived,competition_kind)
     VALUES(?,?,'forest','#295444',?,'',1,1,'farm')`,
  ).run(leagueId, `${leagueClass[0].toUpperCase()}${leagueClass.slice(1)} Farm Pool`, leagueClass);
  ensureUmpirePool(db, leagueId);
  db.prepare('INSERT OR IGNORE INTO divisions(id,league_id,name,ordinal) VALUES(?,?,?,1)').run(
    divisionId,
    leagueId,
    'Farm Clubs',
  );
  const pool = db
    .prepare(
      'SELECT l.competition_kind AS competitionKind,l.classification,l.archived,d.league_id AS leagueId FROM leagues l JOIN divisions d ON d.league_id=l.id WHERE l.id=? AND d.id=?',
    )
    .get(leagueId, divisionId);
  if (
    !pool ||
    pool.competitionKind !== 'farm' ||
    pool.classification !== leagueClass ||
    !pool.archived ||
    pool.leagueId !== leagueId
  )
    conflict('The stable farm pool identity is already in use.');
}

function clubClassAndStatus(db: DatabaseSync, teamId: string) {
  const row = db
    .prepare(
      `SELECT l.classification,l.competition_kind AS competitionKind,l.archived
       FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
       WHERE t.id=?`,
    )
    .get(teamId);
  return row
    ? {
        classification: String(row.classification) as LeagueClass,
        competitionKind: String(row.competitionKind),
        archived: Boolean(row.archived),
      }
    : undefined;
}
