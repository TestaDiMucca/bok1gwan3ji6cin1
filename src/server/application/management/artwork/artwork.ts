import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  artworkFileLimit,
  type ArtworkKind,
  type UploadedArtwork,
  type UploadSettings,
} from '#models/artwork';
import { inTransaction } from '#server/infrastructure/storage/database';
import { conflict, invalid, object } from '#server/application/management/errors';
import { ArtworkFormatError } from '#errors/custom-errors';
import { parseArtwork } from './svg-artwork.ts';

const day = 86_400_000;

export function uploadSettings(db: DatabaseSync): UploadSettings {
  const row = db
    .prepare(
      `SELECT quota_bytes AS quotaBytes, cleanup_enabled AS enabled, last_cleanup AS lastCleanup,
    (SELECT coalesce(sum(bytes),0) FROM artwork) AS bytesUsed FROM upload_settings WHERE id=1`,
    )
    .get()!;
  return {
    quotaBytes: Number(row.quotaBytes),
    bytesUsed: Number(row.bytesUsed),
    cleanupEnabled: Boolean(row.enabled),
    lastCleanup: row.lastCleanup == null ? null : Number(row.lastCleanup),
  };
}

export function saveUploadSettings(db: DatabaseSync, input: unknown) {
  const { quotaBytes, cleanupEnabled } = object(input);
  if (
    typeof quotaBytes !== 'number' ||
    !Number.isSafeInteger(quotaBytes) ||
    quotaBytes < artworkFileLimit ||
    quotaBytes > 10_000_000_000
  )
    invalid('Enter a quota between 1 and 10,000 MB.');
  if (typeof cleanupEnabled !== 'boolean') invalid('Choose whether to enable cleanup.');
  db.prepare('UPDATE upload_settings SET quota_bytes=?,cleanup_enabled=? WHERE id=1').run(
    quotaBytes,
    Number(cleanupEnabled),
  );
  return uploadSettings(db);
}

export function stageArtwork(db: DatabaseSync, input: unknown) {
  const { kind, svg, name } = object(input);
  if (kind !== 'logo' && kind !== 'portrait') invalid('Choose a logo or portrait.');
  if (typeof svg !== 'string') invalid('Choose an SVG file.');
  const bytes = Buffer.byteLength(svg);
  if (!bytes || bytes > artworkFileLimit) invalid('SVG files must be 1 MB or smaller.');
  const parsed = sanitize(svg, kind);
  return inTransaction(db, () => {
    const { bytesUsed, quotaBytes } = uploadSettings(db);
    const storedBytes = Math.max(bytes, Buffer.byteLength(parsed.svg));
    if (storedBytes > artworkFileLimit)
      invalid('SVG files must be 1 MB or smaller after validation.');
    if (bytesUsed + storedBytes > quotaBytes) conflict('The world upload quota is full.');
    const id = randomUUID();
    const filename =
      typeof name === 'string' ? name.split(/[\\/]/).at(-1)?.trim().slice(0, 120) : undefined;
    const label = filename || 'Artwork.svg';
    db.prepare('INSERT INTO artwork(id,kind,svg,bytes,name,colors) VALUES(?,?,?,?,?,?)').run(
      id,
      kind,
      parsed.svg,
      storedBytes,
      label,
      JSON.stringify(parsed.colors),
    );
    return { id, name: label, colors: parsed.colors };
  });
}

export function recentArtwork(db: DatabaseSync, kind: unknown): UploadedArtwork[] {
  if (kind !== 'logo' && kind !== 'portrait') invalid('Choose a logo or portrait.');
  return db
    .prepare(
      "SELECT id,name,colors FROM artwork WHERE kind=? AND id NOT GLOB 'default-letter-[a-z]' ORDER BY rowid DESC LIMIT 50",
    )
    .all(kind)
    .map((row) => ({
      id: String(row.id),
      name: String(row.name),
      colors: JSON.parse(String(row.colors)) as string[],
    }));
}

function sanitize(svg: string, kind: ArtworkKind) {
  try {
    return parseArtwork(svg, kind, { ignoreUnknownStyles: kind === 'logo' });
  } catch (error) {
    if (error instanceof ArtworkFormatError) invalid(error.message);
    throw error;
  }
}

export function artworkSelection(
  db: DatabaseSync,
  kind: ArtworkKind,
  requested: unknown,
  previous?: string | null,
) {
  if (requested === undefined) return previous ?? null;
  if (requested === null) return null;
  if (
    typeof requested !== 'string' ||
    !db.prepare('SELECT 1 FROM artwork WHERE id=? AND kind=?').get(requested, kind)
  ) {
    invalid('Choose an available SVG upload.');
  }
  db.prepare('UPDATE artwork SET flagged_at=NULL WHERE id=? AND flagged_at IS NOT NULL').run(
    requested,
  );
  return requested;
}

const referenced = `
  SELECT logo_id AS id FROM leagues WHERE logo_id IS NOT NULL
  UNION SELECT logo_id FROM teams WHERE logo_id IS NOT NULL
  UNION SELECT logo_id FROM season_league_branding WHERE logo_id IS NOT NULL
  UNION SELECT logo_id FROM season_club_branding WHERE logo_id IS NOT NULL
  UNION SELECT player ->> '$.portrait.customId' FROM players WHERE json_type(player,'$.portrait.customId')='text'
  UNION SELECT node.atom FROM league_creation_drafts draft,json_tree(draft.configuration) node
    WHERE draft.completed_league_id IS NULL AND node.key IN ('logoId','customId') AND node.type='text'
  UNION SELECT node.atom FROM scrub_current_game game,json_tree(game.frozen) node
    WHERE node.key IN ('logoId','customId') AND node.type='text'
`;

export function cleanupArtwork(db: DatabaseSync, now = Date.now()) {
  const settings = uploadSettings(db);
  if (
    !settings.cleanupEnabled ||
    (settings.lastCleanup !== null && now - settings.lastCleanup < day)
  )
    return undefined;
  return inTransaction(db, () => {
    const restored = db
      .prepare(
        `UPDATE artwork SET flagged_at=NULL WHERE flagged_at IS NOT NULL AND id IN (${referenced})`,
      )
      .run().changes;
    const removed = db
      .prepare(`DELETE FROM artwork WHERE flagged_at IS NOT NULL AND id NOT IN (${referenced})`)
      .run().changes;
    const flagged = db
      .prepare(
        `UPDATE artwork SET flagged_at=? WHERE flagged_at IS NULL AND id NOT IN (${referenced})`,
      )
      .run(now).changes;
    db.prepare('UPDATE upload_settings SET last_cleanup=? WHERE id=1').run(now);
    return { flagged, removed, restored };
  });
}
