import type { DatabaseSync } from 'node:sqlite';
import type { LeagueClass } from '#models/league/classification';
import type { ParkQuirk } from '#models/park-quirks';
import { initialFinancialPolicy as policy } from '#data/offseason/financial-policy';
import { frontOfficePolicy } from '#data/offseason/front-office-policy';
import { cityAffinity } from '#helpers/city-affinity';
import { randomFor } from '#helpers/generation/selection';
import { readCity } from '#server/world/cities/repository';
import { readReadiness } from '#server/baseball/players/readiness/repository';
import { readinessPolicy } from '#server/baseball/players/readiness/policy';
import { conflict } from '#server/application/management/errors';
import { initialBudget, initialTerms } from './allocation.ts';
import { signingOrdinal } from './ordinals.ts';
import { recordInitialAllocation } from './funding.ts';
import { generateFrontOfficeQuirks } from '#server/baseball/offseason/front-office/generation';

export function initializeTeamFinance(db: DatabaseSync, teamId: string, migration = false) {
  // Old migrations also use the roster seeder before the ledger exists.
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='club_budgets'").get()) return;
  if (db.prepare('SELECT 1 FROM club_budgets WHERE team_id=?').get(teamId)) return;
  const team = db
    .prepare(
      `SELECT t.city_id,l.classification FROM teams t
    JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id WHERE t.id=?`,
    )
    .get(teamId)!;
  const classification = team.classification as LeagueClass;
  const city = team.city_id ? readCity(db, String(team.city_id)) : undefined;
  const parkRow = db.prepare("SELECT 1 FROM sqlite_schema WHERE name='world_parks'").get()
    ? db
        .prepare(
          `SELECT p.capacity,p.quirks FROM teams t LEFT JOIN world_parks p ON p.id=t.park_id WHERE t.id=?`,
        )
        .get(teamId)
    : undefined;
  const capacity = parkRow?.capacity;
  const parkQuirks = parkRow?.quirks ? (JSON.parse(String(parkRow.quirks)) as ParkQuirk[]) : [];
  const roster = db
    .prepare(
      `SELECT p.id,p.player,p.role,m.slot FROM players p
    JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL WHERE m.team_id=? AND p.retired=0`,
    )
    .all(teamId);
  const influences = new Map(
    roster.map((row) => {
      const profile = JSON.parse(String(row.player));
      const affinity = city ? cityAffinity(profile, city) : { hometown: false, scene: 0 };
      return [
        String(row.id),
        {
          starter: Number(row.slot) <= (row.role === 'batter' ? 9 : 5),
          compatibility:
            1 -
            Math.abs(
              (readReadiness(db, String(row.id))?.readiness ?? 0) -
                readinessPolicy.reference[classification],
            ),
          affinity: affinity.hometown ? 1 : affinity.scene,
        },
      ];
    }),
  );
  const budget = initialBudget(
    teamId,
    classification,
    policy,
    city,
    capacity === null || capacity === undefined ? undefined : Number(capacity),
    parkQuirks,
    {
      frontOfficeQuirks: generateFrontOfficeQuirks(frontOfficePolicy.seed, teamId),
      rosterSize: roster.length,
    },
  );
  const allocation = initialTerms(
    teamId,
    roster.map((row) => String(row.id)),
    budget,
    policy,
    influences,
  );
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='player_unsigned_streaks'").get())
    db.prepare(
      `DELETE FROM player_unsigned_streaks WHERE player_id IN
      (SELECT player_id FROM player_memberships WHERE team_id=? AND ended_at IS NULL)`,
    ).run(teamId);
  if (allocation.migrationException && !migration)
    conflict('The initial roster exceeds the club budget at minimum salaries.');
  const transactionVisibility = db
    .prepare('PRAGMA table_info(offseason_transactions)')
    .all()
    .some(({ name }) => name === 'public_visible');
  db.prepare(
    'INSERT INTO club_budgets(team_id,annual_budget,policy_version,migration_exception) VALUES(?,?,?,?)',
  ).run(teamId, budget, policy.version, allocation.migrationException);
  const ordinal = signingOrdinal(db, teamId);
  recordInitialAllocation(db, teamId, ordinal, budget);
  for (const contract of allocation.contracts) {
    const draw = randomFor(68441, `${policy.version}/${contract.playerId}/preferences`);
    db.prepare(
      `INSERT INTO player_market_preferences(player_id,policy_version,preferences) VALUES(?,?,?)
      ON CONFLICT(player_id) DO NOTHING`,
    ).run(
      contract.playerId,
      policy.version,
      JSON.stringify({ salary: draw(), term: draw(), affinity: draw(), opportunity: draw() }),
    );
    const id = `initial/${teamId}/${contract.playerId}`;
    db.prepare(
      `INSERT INTO player_contracts(id,player_id,team_id,salary,seasons,start_club_season_ordinal,status,policy_version,provenance)
      VALUES(?,?,?,?,?,?,'active',?,'initial-roster')`,
    ).run(
      id,
      contract.playerId,
      teamId,
      contract.salary,
      contract.seasons,
      ordinal,
      policy.version,
    );
    if (transactionVisibility) {
      db.prepare(
        `INSERT INTO offseason_transactions(id,operation_key,league_id,player_id,team_id,contract_id,kind,source,occurred_at,public_visible)
         SELECT ?,?,d.league_id,?,?,?,'signing','initial-roster',0,p.public_known
         FROM teams t JOIN divisions d ON d.id=t.division_id JOIN players p ON p.id=? WHERE t.id=?`,
      ).run(id, id, contract.playerId, teamId, id, contract.playerId, teamId);
    } else {
      db.prepare(
        `INSERT INTO offseason_transactions(id,operation_key,league_id,player_id,team_id,contract_id,kind,source,occurred_at)
         SELECT ?,?,d.league_id,?,?,?,'signing','initial-roster',0 FROM teams t JOIN divisions d ON d.id=t.division_id WHERE t.id=?`,
      ).run(id, id, contract.playerId, teamId, id, teamId);
    }
  }
}

export function initializeWorldFinance(db: DatabaseSync) {
  for (const { id } of db
    .prepare(
      `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id
    JOIN leagues l ON l.id=d.league_id WHERE l.archived=0 ORDER BY t.id`,
    )
    .all())
    initializeTeamFinance(db, String(id), true);
}
