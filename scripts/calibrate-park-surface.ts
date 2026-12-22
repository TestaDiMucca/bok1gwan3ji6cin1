import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { generateParkLayout } from '#data/generation/park-layout';
import { parkEffectPolicy } from '#data/simulation/park-effects';
import { standardV25 } from '#data/simulation/profiles/slice1/standard-v25';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import type { FrozenParkContext } from '#models/park';
import { simulateGame } from '#simulation/game';

const { values } = parseArgs({
  options: {
    games: { type: 'string', default: '40' },
    seed: { type: 'string', multiple: true, default: ['2025', '4117', '9321'] },
    output: { type: 'string' },
  },
});
const games = Number(values.games);
const seeds = values.seed.map(Number);
if (
  !Number.isSafeInteger(games) ||
  games < 1 ||
  games > 10000 ||
  seeds.some((seed) => !Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff)
)
  throw new Error('Use 1–10000 games and unsigned 32-bit seeds.');

const walls = { leftField: 330, centerField: 400, rightField: 330 };
const park: FrozenParkContext = {
  id: 'calibration',
  revision: 1,
  cityId: 'city',
  city: 'City',
  name: 'Park',
  tier: 'earth',
  capacity: 30000,
  quirks: [],
  policy: parkEffectPolicy,
  wallDistances: walls,
  wallHeights: { leftField: 10, centerField: 10, rightField: 10 },
  layout: generateParkLayout('calibration', 'earth', 'wooden', walls),
};
const surfaces = [
  { type: 'grass', condition: 95 },
  { type: 'grass', condition: 65 },
  { type: 'turf', condition: 95 },
] as const;

function measure(seed: number, surface: NonNullable<FrozenParkContext['surface']>) {
  const counts = {
    games,
    runs: 0,
    hits: 0,
    doubles: 0,
    triples: 0,
    homeRuns: 0,
    errors: 0,
    groundBalls: 0,
    groundMuffs: 0,
    foulOuts: 0,
    foulSacrifices: 0,
  };
  for (let i = 0; i < games; i++) {
    const result = simulateGame(
      { ...exhibitionFixture, seed: (seed + i) >>> 0, parkContext: { ...park, surface } },
      exhibitionPitching,
      standardV25,
      9,
    );
    counts.runs += result.home.runs + result.away.runs;
    counts.hits += result.home.hits + result.away.hits;
    counts.errors += result.home.errors + result.away.errors;
    for (const play of result.plays) {
      if (play.outcome === 'double') counts.doubles++;
      if (play.outcome === 'triple') counts.triples++;
      if (play.outcome === 'homeRun') counts.homeRuns++;
      if (play.contact?.kind === 'groundBall') {
        counts.groundBalls++;
        if (play.contact.fielding?.misplay === 'muff') counts.groundMuffs++;
      }
      if (play.pitches.at(-1)?.outcome === 'foul' && play.outcome === 'foulOut') counts.foulOuts++;
      if (play.pitches.at(-1)?.outcome === 'foul' && play.outcome === 'sacrificeFly')
        counts.foulSacrifices++;
    }
  }
  return counts;
}

const report = {
  engine: 9,
  scorer: 5,
  profile: 'standard-v25',
  rules: exhibitionFixture.rules,
  quirks: false,
  gamesPerSeed: games,
  seeds,
  results: seeds.flatMap((seed) =>
    surfaces.map((surface) => ({ seed, surface, counts: measure(seed, surface) })),
  ),
};
const json = JSON.stringify(report, null, 2);
if (values.output) writeFileSync(values.output, json + '\n');
process.stdout.write(json + '\n');
