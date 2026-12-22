import type { DatabaseSync } from 'node:sqlite';
import type { UmpireZone } from '#models/umpire';
import { randomFor } from '#helpers/generation/selection';
import { rosterPlayerName } from '#server/world/seeding/players/localized-player-names';
import { defaultNonPlayerPortrait } from '#server/application/management/portraits';
import type { LeagueClass } from '#models/league/classification';

// Overlapping ranges allow an exceptional lower-tier crew to outperform a higher-tier crew.
const qualityRanges: Record<LeagueClass, readonly [number, number]> = {
  sun: [0.77, 0.99],
  earth: [0.7, 0.97],
  moon: [0.62, 0.95],
};

/** Create a stable pool for each league after the umpire migration. */
export function ensureUmpirePool(db: DatabaseSync, leagueId: string) {
  // Legacy migration fixtures can provision leagues before this table exists.
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='umpire_crews'").get())
    return;
  const league = db.prepare('SELECT classification FROM leagues WHERE id=?').get(leagueId);
  if (!league) return;
  if (
    Number(
      db.prepare('SELECT count(*) AS n FROM umpire_crews WHERE league_id=?').get(leagueId)?.n,
    ) >= 6
  )
    return;
  const [low, high] = qualityRanges[league.classification as LeagueClass] ?? qualityRanges.earth;
  const insert =
    db.prepare(`INSERT OR IGNORE INTO umpire_crews(id,league_id,chief,portrait,quality,zone)
    VALUES(?,?,?,?,?,?)`);
  // Six crews cover ordinary slates while allowing a neutral fallback for larger overlaps.
  for (let i = 0; i < 6; i++) {
    const id = leagueId + '/umpire/' + i;
    const random = randomFor(2700, id);
    const portrait = defaultNonPlayerPortrait(id);
    const name = rosterPlayerName(
      random,
      undefined,
      undefined,
      false,
      portrait.pool === 'f' ? 'female' : 'male',
    ).name;
    const quality = low + (high - low) * random();
    const offset = () => (random() * 2 - 1) * 0.08;
    const zone: UmpireZone = {
      left: -1 + offset(),
      right: 1 + offset(),
      bottom: -1 + offset(),
      top: 1 + offset(),
    };
    insert.run(id, leagueId, name, JSON.stringify(portrait), quality, JSON.stringify(zone));
  }
}
