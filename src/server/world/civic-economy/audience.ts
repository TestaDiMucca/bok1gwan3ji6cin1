import type { DatabaseSync } from 'node:sqlite';
import { readSavedRailNetwork } from '#server/world/rail/repository';

// Limit the estimate to nearby stations and divide at most this share among their clubs.
const maxLinks = 2;
const sourceShare = 0.1;

function nearbyCities(city: string, links: ReadonlyMap<string, string[]>) {
  const seen = new Set([city]);
  let frontier = [city];
  for (let depth = 0; depth < maxLinks; depth++) {
    const next = new Set(
      frontier.flatMap((id) => links.get(id) ?? []).filter((id) => !seen.has(id)),
    );
    frontier = [...next];
    for (const id of frontier) seen.add(id);
  }
  seen.delete(city);
  return seen;
}

export function regionalAudience(db: DatabaseSync) {
  const lines = readSavedRailNetwork(db)?.lines ?? [];
  const links = new Map<string, string[]>();
  for (const {
    stops: [left, right],
  } of lines) {
    links.set(left, [...(links.get(left) ?? []), right]);
    links.set(right, [...(links.get(right) ?? []), left]);
  }
  const towns = db.prepare('SELECT id,population FROM world_cities').all();
  const population = new Map(towns.map(({ id, population }) => [String(id), Number(population)]));
  const clubs = db
    .prepare(
      `SELECT t.id,t.city_id FROM teams t
    JOIN divisions d ON d.id=t.division_id
    JOIN leagues l ON l.id=d.league_id AND l.competition_kind='ordinary'
    JOIN seasons s ON s.id=(SELECT recent.id FROM seasons recent WHERE recent.league_id=l.id
      AND recent.schedule_published=1 ORDER BY recent.number DESC LIMIT 1)
    JOIN season_clubs sc ON sc.season_id=s.id AND sc.team_id=t.id
    WHERE t.city_id IS NOT NULL`,
    )
    .all();
  const reachByCity = new Map<string, Set<string>>();
  const shares = new Map<string, number>();
  for (const club of clubs) {
    const city = String(club.city_id);
    const reach = reachByCity.get(city) ?? nearbyCities(city, links);
    reachByCity.set(city, reach);
    for (const source of reach) shares.set(source, (shares.get(source) ?? 0) + 1);
  }
  const audienceByCity = new Map<string, number>();
  for (const [city, reach] of reachByCity) {
    const total = [...reach].reduce(
      (sum, id) => sum + ((population.get(id) ?? 0) * sourceShare) / shares.get(id)!,
      0,
    );
    audienceByCity.set(city, Math.min(population.get(city) ?? 0, Math.floor(total)));
  }
  return Object.fromEntries(
    clubs.map(({ id, city_id }) => [String(id), audienceByCity.get(String(city_id)) ?? 0]),
  ) as Record<string, number>;
}
