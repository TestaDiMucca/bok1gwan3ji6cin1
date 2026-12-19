import type { ArtworkKind } from '#models/artwork';
import type { DatabaseSync } from 'node:sqlite';
import { parseArtwork } from './svg-artwork.ts';

export interface ArtworkRequest {
  readonly id: string;
  readonly primary?: string;
  readonly secondary?: string;
  readonly jersey?: string;
  readonly cap?: string;
}

export function renderArtwork(db: DatabaseSync, request: ArtworkRequest): string | null {
  const row = db.prepare('SELECT svg,kind FROM artwork WHERE id=?').get(request.id);
  if (!row) return null;
  const color = (value: unknown) =>
    typeof value === 'string' && /^[0-9a-f]{6}$/i.test(value) ? `#${value}` : undefined;
  return parseArtwork(String(row.svg), row.kind as ArtworkKind, {
    primary: color(request.primary),
    secondary: color(request.secondary),
    jerseyPrimary: color(request.jersey),
    hideCap: request.cap === 'off',
    contrastBill: request.cap === 'contrast',
  }).svg;
}
