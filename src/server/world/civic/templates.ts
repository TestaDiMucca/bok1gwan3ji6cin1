import type { DatabaseSync } from 'node:sqlite';
import { randomFor, pick } from '#helpers/generation/selection';
import type { WorldCity } from '#models/world-enrichment';
import type { CivicGender } from '#models/world/civic';
import { civicPortraitPool } from '#data/portraits/civilian';
import { defaultArtwork, readableCivicPortrait } from '#server/application/management/portraits';
import { seedFigure } from './travel.ts';
import { playerLink, writeHeadline } from '#server/world/news/headlines';

interface Template {
  id: string;
  version: number;
  name: string;
  gender: CivicGender;
  portrait?: object;
  interests?: string[];
  influence?: number;
  origin?: { worldId: string; lineage: string; playerId: string } | null;
}
export interface CivicExchange {
  readonly acknowledged: readonly { id: string; payload: string }[];
  readonly templates: readonly { id: string; payload: string }[];
}

/** Transfer through the world writer after the catalog has acknowledged each export. */
export function applyCivicExchange(db: DatabaseSync, exchange: CivicExchange) {
  const ack = db.prepare('DELETE FROM civic_template_outbox WHERE id=? AND payload=?');
  for (const row of exchange.acknowledged) ack.run(row.id, row.payload);
  db.exec('DELETE FROM civic_template_cache');
  const insert = db.prepare('INSERT INTO civic_template_cache(id,payload) VALUES(?,?)');
  for (const template of exchange.templates) insert.run(template.id, template.payload);
}

/** Catalog commits precede acknowledgements so an interrupted exchange can be retried. */
export function prepareCivicExchange(
  world: DatabaseSync,
  catalog: DatabaseSync,
  worldId: string,
): CivicExchange {
  const exports = world
    .prepare(
      'SELECT id,payload,created_at FROM civic_template_outbox ORDER BY created_at,id LIMIT 100',
    )
    .all();
  const save =
    catalog.prepare(`INSERT INTO civic_templates(id,payload,updated_at,exporter) VALUES(?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at,exporter=excluded.exporter
    WHERE (excluded.updated_at,excluded.exporter) >= (civic_templates.updated_at,civic_templates.exporter)`);
  for (const row of exports) save.run(row.id, row.payload, row.created_at, worldId);
  const templates = catalog
    .prepare('SELECT id,payload FROM civic_templates ORDER BY id')
    .all()
    .map((row) => ({ id: String(row.id), payload: String(row.payload) }));
  return {
    acknowledged: exports.map((row) => ({ id: String(row.id), payload: String(row.payload) })),
    templates,
  };
}

/** Restore only portable fields. Source IDs are usable within their original world lineage. */
export function generateCivicFigure(
  db: DatabaseSync,
  seed: number,
  id: string,
  city: WorldCity,
  day: string,
) {
  const random = randomFor(seed, `civic/template/${id}`);
  const world = db.prepare('SELECT world_id,lineage FROM world_identity WHERE id=1').get()!;
  const eligible = db
    .prepare(
      `SELECT t.payload FROM civic_template_cache t
    WHERE NOT EXISTS(SELECT 1 FROM civic_figures f WHERE f.template_id=t.id) ORDER BY t.id`,
    )
    .all()
    .map((row) => JSON.parse(String(row.payload)) as Template)
    .filter((t) => {
      const origin = t.origin;
      if (!origin || origin.worldId !== world.world_id || origin.lineage !== world.lineage)
        return true;
      return !db
        .prepare(
          `SELECT 1 FROM players p WHERE p.id=? AND (p.retired=0
        OR EXISTS(SELECT 1 FROM managers m WHERE m.source_player_id=p.id)
        OR EXISTS(SELECT 1 FROM civic_figures f WHERE f.source_player_id=p.id))`,
        )
        .get(origin.playerId);
    });
  const template = random() < 0.7 && eligible.length ? pick(eligible, random) : undefined;
  seedFigure(db, seed, id, city, day);
  if (!template || !['F', 'M'].includes(template.gender) || typeof template.name !== 'string')
    return;
  const origin = template.origin;
  const local =
    origin && origin.worldId === world.world_id && origin.lineage === world.lineage
      ? db
          .prepare(
            `SELECT p.id FROM players p WHERE p.id=? AND p.retired=1 AND p.public_known=1
      AND EXISTS(SELECT 1 FROM stats_player_totals st JOIN seasons s ON s.id=st.season_id
        JOIN leagues l ON l.id=s.league_id WHERE st.player_id=p.id AND st.phase='regular' AND l.competition_kind='ordinary')
      AND NOT EXISTS(SELECT 1 FROM managers m WHERE m.source_player_id=p.id)
      AND NOT EXISTS(SELECT 1 FROM civic_figures f WHERE f.source_player_id=p.id)`,
          )
          .get(origin.playerId)
      : undefined;
  const portrait =
    template.portrait ?? defaultArtwork(id, 'en-US', civicPortraitPool(template.gender)).recipe;
  const interests = (template.interests ?? []).filter((key) =>
    db.prepare('SELECT 1 FROM world_interests WHERE id=?').get(key),
  );
  db.prepare(
    `UPDATE civic_figures SET name=?,gender=?,portrait=?,interests=?,influence=?,locked=1,
    template_id=?,template_origin=?,source_player_id=? WHERE id=?`,
  ).run(
    template.name,
    template.gender,
    JSON.stringify(
      readableCivicPortrait(
        template.gender,
        portrait as Parameters<typeof readableCivicPortrait>[1],
      ),
    ),
    JSON.stringify(interests),
    Math.max(1, Math.min(100, Number(template.influence ?? 50))),
    template.id,
    origin ? JSON.stringify(origin) : null,
    local?.id ?? null,
    id,
  );
  if (local) {
    db.prepare("UPDATE player_career_links SET career='civic' WHERE player_id=?").run(local.id);
    const receipt = `civic-return:${id}`;
    writeHeadline(db, {
      id: receipt,
      kind: 'civicReturn',
      now: Date.parse(day + 'T00:00:00Z'),
      title: `${template.name} returns home as a civic figure`,
      links: [playerLink(String(local.id), template.name)],
    });
  }
}
