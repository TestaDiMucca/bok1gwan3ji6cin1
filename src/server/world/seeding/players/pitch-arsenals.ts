import { randomFor, randomInteger } from '#helpers/generation/selection';
import { pitchTypes, type PitchKind } from '#models/pitch-types';
import type { PitchOffering, PitchRepertoire, PitcherProfile } from '#models/player-profile';

export type ArsenalRole = 'starter' | 'relief' | 'neutral';

// These starting distributions give starters more options and short relievers fewer.
const counts = {
  starter: [0.35, 0.8],
  relief: [0.45, 0.9],
} as const;

/** Generate a stable repertoire without changing the other player draws. */
export function generatePitchArsenal(
  seed: number,
  id: string,
  role: ArsenalRole,
  ratings: PitcherProfile = {},
  hand: 'left' | 'right' = 'right',
): PitchRepertoire {
  const roleDraw = randomFor(seed, `${id}/arsenal/role`);
  const profile = arsenalRole(role, ratings, roleDraw);
  const countDraw = roleDraw();
  const [first, second] = counts[profile];
  const count =
    profile === 'starter'
      ? countDraw < first
        ? 3
        : countDraw < second
          ? 4
          : 5
      : countDraw < first
        ? 2
        : countDraw < second
          ? 3
          : 4;
  const style = randomFor(seed, `${id}/arsenal/style`);
  const typeDraw = randomFor(seed, `${id}/arsenal/types`);
  const { power, ground } = arsenalStyle(ratings, style);
  const kinds = arsenalKinds(typeDraw, power, ground, count, profile, hand);
  const speed = randomFor(seed, `${id}/arsenal/speed`);
  const hardSpeed = Math.max(
    86,
    Math.min(100, randomInteger(speed, 89, 97) + Math.round(power * 2)),
  );
  const quality = randomFor(seed, `${id}/arsenal/quality`);
  const usage = randomFor(seed, `${id}/arsenal/usage`);
  const signature =
    quality() < 0.35
      ? 0
      : Math.min(kinds.length - 1, 1 + Math.floor(quality() * (kinds.length - 1)));
  // Spread usage across more pitches for starters and give relief pitchers a narrower mix.
  const primaryShare = profile === 'starter' ? 0.35 + usage() * 0.25 : 0.4 + usage() * 0.25;
  // A breaking pitch or changeup can lead usage even when the hard pitch is listed first.
  const secondaryLead = kinds.findIndex(
    (kind, index) =>
      index > 0 && (kind === 'slider' || kind === 'curveball' || kind === 'changeup'),
  );
  const lead = secondaryLead > 0 && usage() < 0.2 ? secondaryLead : 0;
  const remaining = kinds.filter((_, index) => index !== lead).map(() => 0.2 + usage());
  const total = remaining.reduce((a, b) => a + b, 0);
  let remainderIndex = 0;
  const pitches = kinds.map((kind, index): PitchOffering => ({
    kind,
    velocity:
      kind === 'knuckleball'
        ? randomInteger(speed, 65, 78)
        : Math.max(
            45,
            Math.min(
              105,
              hardSpeed + pitchTypes[kind].referenceMph - 93 + randomInteger(speed, -2, 2),
            ),
          ),
    quality:
      Math.round(
        Math.max(-1, Math.min(1, (quality() - 0.5) * 0.9 + (index === signature ? 0.35 : 0))) * 100,
      ) / 100,
    usage:
      index === lead ? primaryShare : ((1 - primaryShare) * remaining[remainderIndex++]) / total,
  }));
  return pitches as unknown as PitchRepertoire;
}

function arsenalRole(role: ArsenalRole, ratings: PitcherProfile, draw: () => number) {
  if (role === 'neutral') return draw() < 0.5 ? 'starter' : 'relief';
  if (
    role === 'relief' &&
    draw() < Math.max(0.15, Math.min(0.7, 0.35 + (ratings.stamina ?? 0) * 0.3))
  )
    return 'starter';
  return role;
}

function arsenalStyle(ratings: PitcherProfile, style: () => number) {
  const styles = [
    { kind: 'power', score: (ratings.whiff ?? 0) + style() },
    { kind: 'control', score: (ratings.command ?? 0) + style() },
    { kind: 'ground', score: (ratings.groundBallTendency ?? 0) + style() },
    { kind: 'mixed', score: 0.55 + style() * 0.35 },
  ] as const;
  const chosen = styles.reduce((best, item) => (item.score > best.score ? item : best)).kind;
  return {
    power: chosen === 'power' ? 0.8 : chosen === 'control' ? -0.35 : 0,
    ground: chosen === 'ground' ? 0.8 : (ratings.groundBallTendency ?? 0) * 0.4,
  };
}

function arsenalKinds(
  typeDraw: () => number,
  power: number,
  ground: number,
  count: number,
  role: Exclude<ArsenalRole, 'neutral'>,
  hand: 'left' | 'right',
): PitchKind[] {
  const specialist = typeDraw() < 0.012;
  // Sinker-led mixes are more common in relief, particularly for left-handers.
  // Ground-ball styles increase the chance of a sinker. Cap it to retain other hard pitches.
  const sinkerChance = Math.max(
    0.08,
    Math.min(0.6, (role === 'relief' ? 0.27 : 0.21) + (hand === 'left' ? 0.08 : 0) + ground * 0.12),
  );
  const hard: PitchKind = specialist
    ? 'fastball'
    : typeDraw() < sinkerChance
      ? 'sinker'
      : typeDraw() < 0.05
        ? 'cutter'
        : 'fastball';
  const pool: PitchKind[] = [
    'fastball',
    'slider',
    'curveball',
    'changeup',
    'sweeper',
    'sinker',
    'cutter',
  ];
  const kinds: PitchKind[] = specialist ? ['knuckleball', 'fastball'] : [hard];
  while (kinds.length < (specialist ? 2 : count)) {
    const choices = pool.filter((kind) => !kinds.includes(kind));
    // Power favors sliders and lower-velocity styles favor changeups. Keep sweepers rare
    // and allow additional hard pitches without making them the usual secondary.
    const weights = choices.map((kind) =>
      kind === 'slider'
        ? Math.max(0.2, 1 + power * 0.5)
        : kind === 'changeup'
          ? Math.max(0.2, 1 - power * 0.4)
          : kind === 'sweeper'
            ? 0.22
            : kind === 'fastball'
              ? 0.7
              : kind === 'cutter'
                ? 0.2
                : kind === 'sinker'
                  ? 0.35
                  : 0.5,
    );
    let pick = typeDraw() * weights.reduce((a, b) => a + b, 0);
    let selected = choices[choices.length - 1];
    for (let i = 0; i < choices.length; i++) {
      pick -= weights[i];
      if (pick < 0) {
        selected = choices[i];
        break;
      }
    }
    kinds.push(selected);
  }
  return kinds;
}
