import type { DatabaseSync } from 'node:sqlite';
import { readCities } from '#server/world/cities/repository';
import { pick, randomFor, randomInteger, sampleDistinct } from '#helpers/generation/selection';
import { weightedChoice } from '#helpers/random';
import { generationLocales } from '#models/generation-locales';
import { civicGenders } from '#models/world/civic';
import { generatedInterests } from '#server/baseball/players/interests';
import { generatedNonPlayerPortrait } from '#server/application/management/portraits';
import { rosterPlayerName } from '#server/world/seeding/players/localized-player-names';
import {
  civilianClothing,
  civilianHats,
  civicPortraitPool,
  generateCivicOutfitPalette,
} from '#data/portraits/civilian';
import type { WorldCity } from '#models/world-enrichment';
import { civicDay, afterDays, civicVisitDays } from './calendar.ts';
import { civicInfluence } from './influence.ts';
import { backfillPlayerCivicFavorites } from './player-favorites.ts';

// Limit the world pool and set the number of calendar days at each stop.
const poolLimit = 24;

const [noHat, ...hatStyles] = civilianHats;
// Generate more figures without headwear than with all hat styles combined.
const civicHatWeights = [
  [noHat, 12],
  ...hatStyles.map((hat) => [hat, 1] as const),
  ['1', 1],
  ['2', 1],
] as const;

export function initializeCivicFigures(db: DatabaseSync, seed: number, now: number) {
  if (db.prepare('SELECT initialized FROM civic_lifecycle WHERE id=1').get()?.initialized) return;
  db.prepare('UPDATE civic_lifecycle SET initialized=1 WHERE id=1').run();
  if (db.prepare('SELECT 1 FROM civic_figures LIMIT 1').get()) return;
  const cities = readCities(db).sort((a, b) => a.id.localeCompare(b.id));
  const homes = sampleDistinct(
    cities,
    Math.min(cities.length, poolLimit),
    randomFor(seed, 'civic/homes'),
  );
  const day = civicDay(now);
  for (const [index, city] of homes.entries()) {
    const id = 'civic-' + (index + 1);
    seedFigure(db, seed, id, city, day);
  }
  backfillPlayerCivicFavorites(db);
}

export function seedFigure(
  db: DatabaseSync,
  seed: number,
  id: string,
  city: WorldCity,
  day: string,
) {
  const random = randomFor(seed, id);
  const gender = pick(civicGenders, random);
  const [first, ...rest] = generationLocales;
  const weight = <T extends (typeof generationLocales)[number]>(key: T) =>
    [key, city.localeWeights.weights[key]] as const;
  const locale = weightedChoice([weight(first), ...rest.map(weight)], random());
  const name = rosterPlayerName(
    random,
    undefined,
    locale,
    true,
    gender === 'F' ? 'female' : 'male',
  );
  const base = generatedNonPlayerPortrait(seed + '/' + id, civicPortraitPool(gender));
  const portrait = {
    ...base,
    hair:
      gender === 'M'
        ? pick(['1', '3', '8', '13', '20', 'receding', 'combover', 'bald-top'], random)
        : base.hair,
    cap: weightedChoice(civicHatWeights, random()),
    jersey: pick(civilianClothing[gender], random),
    outfitPalette: generateCivicOutfitPalette(randomFor(seed, `civic/outfit/${id}`)),
  };
  db.prepare(
    'INSERT INTO civic_figures(id,name,gender,hometown_id,interests,portrait,next_day,influence) VALUES(?,?,?,?,?,?,?,?)',
  ).run(
    id,
    name.name,
    gender,
    city.id,
    JSON.stringify(generatedInterests(seed, id)),
    JSON.stringify(portrait),
    afterDays(day, randomInteger(random, 1, civicVisitDays)),
    civicInfluence(seed, id),
  );
  openVisit(db, id, city.id, day);
}

function openVisit(db: DatabaseSync, id: string, city: string, day: string) {
  db.prepare('INSERT INTO civic_visits(figure_id,city_id,arrival) VALUES(?,?,?)').run(
    id,
    city,
    day,
  );
}

function destination(
  cities: readonly WorldCity[],
  interests: readonly string[],
  home: string,
  random: number,
) {
  const matches = cities
    .filter(({ id }) => id !== home)
    .map(({ id, scene }) => ({
      id,
      weights: scene.filter((entry) => interests.includes(entry.id)),
    }))
    .filter(({ weights }) => weights.length > 0);
  // Normalize before adding weights so large custom scene values cannot overflow.
  const scale = matches.reduce(
    (maximum, { weights }) => Math.max(maximum, ...weights.map(({ weight }) => weight)),
    0,
  );
  const [first, ...rest] = matches.map(
    ({ id, weights }) =>
      [id, weights.reduce((sum, entry) => sum + entry.weight / scale, 0)] as const,
  );
  return first ? weightedChoice([first, ...rest], random) : home;
}

export function advanceCivicVisits(db: DatabaseSync, now: number) {
  const day = civicDay(now);
  const due = db
    .prepare(
      `SELECT f.id,f.hometown_id,f.interests,v.city_id FROM civic_figures f
    JOIN civic_visits v ON v.figure_id=f.id AND v.departure IS NULL WHERE f.next_day<=? ORDER BY f.id`,
    )
    .all(day);
  if (!due.length) return;
  const seed = Number(db.prepare('SELECT seed FROM city_economy_state').get()?.seed ?? 0);
  const cities = readCities(db).sort((a, b) => a.id.localeCompare(b.id));
  for (const figure of due) {
    const id = String(figure.id);
    const home = String(figure.hometown_id);
    const current = String(figure.city_id);
    const next =
      current !== home
        ? home
        : destination(
            cities,
            JSON.parse(String(figure.interests)),
            home,
            randomFor(seed, id + '/' + day)(),
          );
    if (next !== current) {
      db.prepare('UPDATE civic_visits SET departure=? WHERE figure_id=? AND departure IS NULL').run(
        day,
        id,
      );
      openVisit(db, id, next, day);
    }
    db.prepare('UPDATE civic_figures SET next_day=? WHERE id=?').run(
      afterDays(day, civicVisitDays),
      id,
    );
  }
}
