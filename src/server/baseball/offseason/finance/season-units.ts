import type { DatabaseSync } from 'node:sqlite';

/** Allocate the remaining original guarantees to the receiving club's local clock. */
export function transferSeasonUnits(db: DatabaseSync, from: string, to: string, start: number) {
  const units = db
    .prepare(
      `SELECT u.root_contract_id,u.unit_index FROM contract_season_units u
    LEFT JOIN contract_unit_credits x ON x.root_contract_id=u.root_contract_id AND x.unit_index=u.unit_index
    WHERE u.contract_id=? AND x.root_contract_id IS NULL ORDER BY u.club_season_ordinal`,
    )
    .all(from);
  db.prepare('DELETE FROM contract_season_units WHERE contract_id=?').run(to);
  const insert = db.prepare('INSERT INTO contract_season_units VALUES(?,?,?,?)');
  units.forEach((unit, index) =>
    insert.run(to, start + index, unit.root_contract_id, unit.unit_index),
  );
}

export function receivingSeasonPlan(
  db: DatabaseSync,
  contractId: string,
  teamId: string,
  ordinal: number,
) {
  const row = db
    .prepare(
      `SELECT s.id AS season,s.period_start AS start,s.period_end AS end FROM club_season_ordinals o
    JOIN contract_calendar_seasons s ON s.id=o.season_id WHERE o.team_id=? AND o.ordinal=?`,
    )
    .get(teamId, ordinal);
  if (row?.start == null || row.end == null) return { start: ordinal };
  const latest = db
    .prepare(
      `SELECT x.root_contract_id,x.unit_index FROM contract_unit_credits x
    JOIN contract_season_units u ON u.root_contract_id=x.root_contract_id
    WHERE u.contract_id=? ORDER BY x.unit_index DESC LIMIT 1`,
    )
    .get(contractId);
  if (latest) {
    const known = db
      .prepare(
        `SELECT 1 FROM contract_credit_periods x
      JOIN contract_calendar_seasons p ON p.id=x.season_id
      JOIN contract_calendar_seasons target ON target.id=?
      WHERE x.root_contract_id=? AND x.unit_index=? AND p.period_domain=target.period_domain LIMIT 1`,
      )
      .get(row.season, latest.root_contract_id, latest.unit_index);
    // Constant clocks have no calendar dates. Map the first cross-clock
    // current season to the latest credit and preserve that mapping on transfer.
    if (!known)
      return {
        start: ordinal + 1,
        alias: {
          root: String(latest.root_contract_id),
          unit: Number(latest.unit_index),
          season: String(row.season),
        },
      };
  }
  const already = db
    .prepare(
      `SELECT max(prior.period_end) AS end FROM contract_credit_periods x
    JOIN contract_season_units u ON u.root_contract_id=x.root_contract_id
    JOIN contract_calendar_seasons prior ON prior.id=x.season_id
    JOIN contract_calendar_seasons next ON next.id=?
    WHERE u.contract_id=? AND prior.period_domain=next.period_domain AND prior.period_start<next.period_end
      AND next.period_start<prior.period_end`,
    )
    .get(row.season, contractId);
  const start =
    already?.end == null
      ? ordinal
      : ordinal +
        Math.ceil(
          (Number(already.end) - Number(row.start)) / (Number(row.end) - Number(row.start)),
        );
  return { start };
}

export function recordSeasonAlias(db: DatabaseSync, plan: ReturnType<typeof receivingSeasonPlan>) {
  if (plan.alias)
    db.prepare('INSERT OR IGNORE INTO contract_credit_aliases VALUES(?,?,?)').run(
      plan.alias.root,
      plan.alias.unit,
      plan.alias.season,
    );
}

/** The unique original unit and shared calendar season prevent duplicate credits. */
export function creditSeasonUnits(db: DatabaseSync, seasonId: string) {
  db.prepare(
    `INSERT OR IGNORE INTO contract_unit_credits
    SELECT u.root_contract_id,u.unit_index,c.id,o.season_id,s.shared_season
    FROM player_contracts c JOIN club_season_ordinals o ON o.team_id=c.team_id
    JOIN contract_calendar_seasons s ON s.id=o.season_id JOIN season_playoffs p ON p.season_id=o.season_id
    JOIN contract_season_units u ON u.contract_id=c.id AND u.club_season_ordinal=o.ordinal
    WHERE o.season_id=? AND p.champion_team_id IS NOT NULL AND c.status IN ('active','renewed')
      AND NOT EXISTS(SELECT 1 FROM trade_contract_segments t WHERE t.prior_contract_id=c.id)
      AND NOT EXISTS(SELECT 1 FROM contract_credit_periods x JOIN contract_calendar_seasons prior ON prior.id=x.season_id
        WHERE x.root_contract_id=u.root_contract_id AND prior.period_domain=s.period_domain
          AND prior.period_start<s.period_end AND s.period_start<prior.period_end)`,
  ).run(seasonId);
  db.prepare(
    `INSERT OR IGNORE INTO contract_season_credits(contract_id,season_id,club_season_ordinal)
    SELECT x.contract_id,x.season_id,u.club_season_ordinal FROM contract_unit_credits x
    JOIN contract_season_units u ON u.contract_id=x.contract_id AND u.root_contract_id=x.root_contract_id
      AND u.unit_index=x.unit_index WHERE x.season_id=?`,
  ).run(seasonId);
}
