import type { DatabaseSync } from 'node:sqlite';
import {
  awardCategories,
  type AwardCategory,
  type AwardGroup,
  type AwardInstance,
} from '#models/awards';

type Recipient = 'player' | 'team';
const previewSize = 10;
const pageSize = 20;

function visible(db: DatabaseSync, type: Recipient, id: string) {
  return Boolean(
    type === 'player'
      ? db.prepare('SELECT 1 FROM players WHERE id=? AND public_known=1').get(id)
      : db
          .prepare(
            `SELECT 1 FROM teams t JOIN divisions d ON d.id=t.division_id
        JOIN leagues l ON l.id=d.league_id WHERE t.id=? AND l.competition_kind='ordinary'`,
          )
          .get(id),
  );
}

function instance(row: Record<string, unknown>): AwardInstance {
  const context = JSON.parse(String(row.context)) as Omit<AwardInstance, 'id' | 'category'>;
  return {
    ...context,
    id: `${row.season_id}/${row.category}/${row.slot}`,
    category: row.category as AwardCategory,
  };
}

/** Fetch all requested recipients in one query, keeping ten instances per category. */
export function awardGroups(
  db: DatabaseSync,
  type: Recipient,
  ids: readonly string[],
): Record<string, AwardGroup[]> {
  const groups: Record<string, AwardGroup[]> = Object.create(null);
  if (!ids.length) return groups;
  const rows = db
    .prepare(
      `WITH ranked AS (
    SELECT a.*,count(*) OVER(PARTITION BY a.recipient_id,a.category) AS total,
      row_number() OVER(PARTITION BY a.recipient_id,a.category ORDER BY coalesce(r.cutoff,a.evidence ->> '$.selectedAt',0) DESC,a.season_id DESC,a.slot) AS rank
    FROM season_awards a LEFT JOIN award_runs r ON r.season_id=a.season_id AND r.status='complete'
    WHERE a.recipient_type=? AND a.recipient_id IN (SELECT value FROM json_each(?))
      AND (a.category='allStar' OR r.status='complete')
      AND (?<>'player' OR EXISTS(SELECT 1 FROM players p WHERE p.id=a.recipient_id AND p.public_known=1))
  ) SELECT * FROM ranked WHERE rank<=? ORDER BY recipient_id,category,rank`,
    )
    .all(type, JSON.stringify(ids), type, previewSize);
  for (const row of rows) {
    const id = String(row.recipient_id);
    const list = (groups[id] ??= []);
    let group = list.find((g) => g.category === row.category);
    if (!group) {
      group = { category: row.category as AwardCategory, count: Number(row.total), recent: [] };
      list.push(group);
    }
    group.recent.push(instance(row));
  }
  return groups;
}

export function awardHistory(
  db: DatabaseSync,
  type: Recipient,
  id: string,
  category: AwardCategory,
  page: number,
) {
  if (!visible(db, type, id) || !awardCategories.includes(category)) return null;
  const rows = db
    .prepare(
      `SELECT a.*,count(*) OVER() AS total FROM season_awards a
    LEFT JOIN award_runs r ON r.season_id=a.season_id AND r.status='complete'
    WHERE a.recipient_type=? AND a.recipient_id=? AND a.category=?
      AND (a.category='allStar' OR r.status='complete')
    ORDER BY coalesce(r.cutoff,a.evidence ->> '$.selectedAt',0) DESC,a.season_id DESC,a.slot LIMIT ? OFFSET ?`,
    )
    .all(type, id, category, pageSize, (page - 1) * pageSize);
  return { instances: rows.map(instance), total: Number(rows[0]?.total ?? 0), pageSize };
}

export function awardRecipientExists(db: DatabaseSync, type: Recipient, id: string) {
  return visible(db, type, id);
}
