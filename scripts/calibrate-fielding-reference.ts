import { fieldingEvidence } from '#helpers/fielding-evidence';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import type { ExhibitionTeam, Player } from '#models/exhibition';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import { initializeLeague, readCurrentSeasons } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';

const { values } = parseArgs({
  options: {
    seed: { type: 'string', multiple: true },
    games: { type: 'string', default: '60' },
    output: { type: 'string', default: 'calibration/fielding-reference-v1.json' },
    'write-reference': { type: 'boolean', default: false },
  },
});
const seeds = (values.seed ?? ['2025', '4117']).map(Number);
const games = Number(values.games);
if (
  !seeds.length ||
  seeds.some((n) => !Number.isSafeInteger(n) || n < 0) ||
  !Number.isSafeInteger(games) ||
  games < 1 ||
  games > 810
)
  throw new Error('Use nonnegative seeds and 1–810 games per seed.');

interface Sample {
  count: number;
  outs: number;
  expected: number;
  fitted: number;
}
const groups = new Map<string, Sample>();
function observe(key: string, out: number, expected: number, fitted: number) {
  const sample = groups.get(key) ?? { count: 0, outs: 0, expected: 0, fitted: 0 };
  sample.count++;
  sample.outs += out;
  sample.expected += expected;
  sample.fitted += fitted;
  groups.set(key, sample);
}
function neutralPlayer<T extends Player>(player: T): T {
  return {
    ...player,
    traits: { ...player.traits, speed: 0, reads: 0 },
    fieldingProfile: undefined,
    fieldingErrorScale: undefined,
    quirks: undefined,
    modifiers: undefined,
  };
}
function neutralTeam(team: ExhibitionTeam): ExhibitionTeam {
  return {
    ...team,
    lineup: team.lineup.map(neutralPlayer),
    startingPitcher: neutralPlayer(team.startingPitcher),
    coaching: undefined,
    managerStrategy: undefined,
    managerQuirks: undefined,
    managerAbsent: true,
    ...(team.available && {
      available: {
        bench: team.available.bench.map(neutralPlayer),
        relief: team.available.relief.map(neutralPlayer),
      },
    }),
  };
}
function neutralGame(game: FrozenGame): FrozenGame {
  return {
    ...game,
    fixture: {
      ...game.fixture,
      away: neutralTeam(game.fixture.away),
      home: neutralTeam(game.fixture.home),
    },
  };
}
for (const seed of seeds) {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed, preset: 'short', quirkRatings: false });
  db.exec(`UPDATE players SET player=json_remove(player,'$.quirks','$.quirkGeneration','$.pepTalk');
    UPDATE managers SET quirks=NULL; UPDATE world_parks SET quirks='[]';`);
  const seasons = new Map(readCurrentSeasons(db).map((season) => [season.id, season]));
  const fixtures = db
    .prepare(
      `SELECT id,season_id AS seasonId,away_season_id AS awaySeasonId,
    home_team_id AS homeId,away_team_id AS awayId,scheduled_at AS scheduledAt,phase,slate
    FROM scheduled_games WHERE phase='regular' ORDER BY slate,slot,id LIMIT ?`,
    )
    .all(games) as unknown as (Parameters<typeof freezeGame>[2] & { slate: number })[];
  for (const fixture of fixtures) {
    const frozen = neutralGame(
      freezeGame(
        db,
        seasons,
        fixture,
        fixture.slate,
        'standard-v24',
        { modifiers: false, quirks: false },
        Date.UTC(2025, 2, 27),
      ),
    );
    const playback = createPlayback(frozen);
    while (playback.snapshot().status === 'playing') {
      const event = playback.advance();
      const play = event?.play;
      const opportunity = fieldingEvidence(play?.contact)?.opportunity;
      if (!play || !opportunity?.referenceKey || opportunity.baseExpectedOuts === undefined)
        continue;
      const out = Number(play.defense.some(({ retires }) => retires === play.batterId));
      observe(
        opportunity.referenceKey,
        out,
        opportunity.baseExpectedOuts,
        opportunity.expectedOuts,
      );
      observe(
        opportunity.referenceKey.split('/')[0],
        out,
        opportunity.baseExpectedOuts,
        opportunity.expectedOuts,
      );
    }
  }
  process.stdout.write(`Completed neutral fielding seed ${seed}\n`);
}

// Shrink sparse bins toward their position estimate and positions toward the timing model.
// More prior opportunities reduce the effect of small samples.
const positionPrior = 20;
const binPrior = 10;
// Bins with fewer observations use the position estimate directly.
const minimumBinSample = 5;
const corrections: Record<string, number> = {};
for (const [key, sample] of groups) {
  if (!key.includes('/'))
    corrections[key] = (sample.outs - sample.expected) / (sample.count + positionPrior);
}
for (const [key, sample] of groups) {
  if (!key.includes('/') || sample.count < minimumBinSample) continue;
  const prior = corrections[key.split('/')[0]] ?? 0;
  corrections[key] = (sample.outs - sample.expected + binPrior * prior) / (sample.count + binPrior);
}
mkdirSync(dirname(values.output), { recursive: true });
writeFileSync(
  values.output,
  JSON.stringify(
    {
      version: 1,
      profile: 'standard-v24',
      engine: 9,
      scorer: 5,
      rules: 'generated short schedule, default playing rules',
      seeds,
      games,
      quirks: false,
      quirkRatings: false,
      modifiers: false,
      groups: Object.fromEntries(groups),
      corrections,
    },
    null,
    2,
  ),
);
if (values['write-reference']) {
  writeFileSync(
    'src/data/simulation/fielding-reference-v1.ts',
    `/** Neutral fielding corrections. Seeds ${seeds.join(', ')}, ${games} games per seed. */\n` +
      `export const neutralFieldingReferenceV1: Readonly<Record<string, number>> = ${JSON.stringify(corrections, null, 2)};\n`,
  );
}
