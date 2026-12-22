import type { DatabaseSync } from 'node:sqlite';
import type { ClubStyle } from '#models/league/league';
import type { ManagedPlayer } from '#models/management';
import type { LeagueClass } from '#models/league/classification';
import { clubStyles } from '#data/generation/league-defaults';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { frontOfficePolicy } from '#data/offseason/front-office-policy';
import { randomFor } from '#helpers/generation/selection';
import { writeRerolledAbilities } from '#server/application/management/players/generation/player-draft';
import { readWorldSettings } from '#server/application/management/world/world';
import { originGenerator } from '#server/baseball/players/origin/origin';
import { playerEcosystems } from '#server/baseball/players/ecosystems';
import { readinessPolicy } from '#server/baseball/players/readiness/policy';
import { generateFrontOfficeQuirks } from '#server/baseball/offseason/front-office/generation';
import { generatedManagerQuirks } from '#server/baseball/league/managers/quirks';
import { generatedManagerTraits } from '#server/baseball/league/managers/strategy/traits';
import { generatedCoachSkills } from '#server/baseball/coaching/staff';

export function rerollProfiles(
  db: DatabaseSync,
  teamIds: readonly string[],
  seasonIds: readonly string[],
  seed: number,
  draftManagerIds: readonly string[] = [],
) {
  if (!db.isTransaction) throw new Error('Re-rolling profiles requires a transaction.');
  const ids = JSON.stringify(teamIds);
  const styles = Object.keys(clubStyles) as ClubStyle[];
  const teams = db
    .prepare(
      `SELECT t.id,l.classification FROM teams t JOIN divisions d ON d.id=t.division_id
    JOIN leagues l ON l.id=d.league_id WHERE t.id IN (SELECT value FROM json_each(?))`,
    )
    .all(ids);
  const styleByTeam = new Map<string, ClubStyle>();
  for (const team of teams) {
    const id = String(team.id);
    const style = styles[Math.floor(randomFor(seed, id + '/club-style')() * styles.length)]!;
    styleByTeam.set(id, style);
    db.prepare('UPDATE teams SET style=?,revision=revision+1 WHERE id=?').run(style, id);
    db.prepare(
      `INSERT INTO club_front_office_policies(team_id,revision,seed,policy_version,quirks)
      VALUES(?,0,?,?,?) ON CONFLICT(team_id) DO UPDATE SET seed=excluded.seed,
      policy_version=excluded.policy_version,quirks=excluded.quirks,revision=revision+1`,
    ).run(id, seed, frontOfficePolicy.version, JSON.stringify(generateFrontOfficeQuirks(seed, id)));
  }
  const players = db
    .prepare(
      `SELECT p.*,m.slot,m.team_id FROM players p
    JOIN player_memberships m ON m.player_id=p.id WHERE m.ended_at IS NULL AND p.retired=0
    AND m.team_id IN (SELECT value FROM json_each(?)) ORDER BY p.id`,
    )
    .all(ids);
  const classification = new Map(teams.map((t) => [String(t.id), t.classification as LeagueClass]));
  const world = readWorldSettings(db, true);
  const originFor = originGenerator(db, seed);
  for (const row of players) {
    const id = String(row.id);
    const team = String(row.team_id);
    const player: ManagedPlayer = {
      id,
      role: row.role as ManagedPlayer['role'],
      slot: Number(row.slot),
      revision: Number(row.revision),
      retired: false,
      profile: JSON.parse(String(row.player)),
      eligibleEcosystems: playerEcosystems(db, id),
    };
    writeRerolledAbilities(db, player, { seed, style: styleByTeam.get(team), world, originFor });
    db.prepare(
      "UPDATE player_time SET overrides='{}',burden_override=NULL,revision=revision+1 WHERE player_id=?",
    ).run(id);
    const draw = randomFor(seed, 'readiness/potential/' + id)();
    const reference = readinessPolicy.reference[classification.get(team) ?? 'sun'];
    db.prepare(
      `INSERT INTO player_readiness VALUES(?,?,?,?,1,0) ON CONFLICT(player_id)
      DO UPDATE SET potential=excluded.potential,readiness=excluded.readiness,peak=excluded.peak,
      policy_version=1,revision=revision+1`,
    ).run(id, draw ** 2, reference, reference);
    const preference = randomFor(seed, initialFinancialPolicy.version + '/' + id + '/preferences');
    db.prepare(
      `INSERT INTO player_market_preferences VALUES(?,?,?) ON CONFLICT(player_id)
      DO UPDATE SET policy_version=excluded.policy_version,preferences=excluded.preferences`,
    ).run(
      id,
      initialFinancialPolicy.version,
      JSON.stringify({
        salary: preference(),
        term: preference(),
        affinity: preference(),
        opportunity: preference(),
      }),
    );
  }
  const seasons = JSON.stringify(seasonIds);
  const managers = db
    .prepare(
      `SELECT manager_id AS id FROM season_managers WHERE season_id IN (SELECT value FROM json_each(?))
      UNION SELECT value AS id FROM json_each(?)`,
    )
    .all(seasons, JSON.stringify(draftManagerIds));
  for (const { id } of managers) {
    const key = String(id) + '/reroll/' + seed;
    const quirks = generatedManagerQuirks(key);
    db.prepare('UPDATE managers SET quirks=?,traits=?,revision=revision+1 WHERE id=?').run(
      JSON.stringify(quirks),
      JSON.stringify(generatedManagerTraits(key, quirks)),
      id,
    );
  }
  const coaches = db
    .prepare(
      `SELECT DISTINCT coach_id AS id FROM coach_assignments
    WHERE ended_at IS NULL AND season_id IN (SELECT value FROM json_each(?))`,
    )
    .all(seasons);
  for (const { id } of coaches) {
    const key = String(id) + '/reroll/' + seed;
    const skills = generatedCoachSkills(key, randomFor(seed, key));
    db.prepare('UPDATE coaches SET strengths=?,traits=?,revision=revision+1 WHERE id=?').run(
      JSON.stringify(skills.strengths),
      JSON.stringify(skills.traits),
      id,
    );
  }
}
