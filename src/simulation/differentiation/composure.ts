import { randomFor } from '#helpers/generation/selection';
import { traitScale, traitScore } from '#helpers/trait-scale';
import type { GameBoxScore, BattingSide } from '#models/game-result';
import type { ExhibitionFixture, GamePitcher, Player } from '#models/exhibition';
import type { GameState } from '#simulation/rules/game-flow';
import type { SubjectForm } from '#models/differentiation';

export interface ComposureTuning {
  readonly recoveryChance: number;
  readonly shakenChance: number;
  readonly shakenMagnitude: number;
}

export function shakenTuning(fixture: ExhibitionFixture, tuning?: ComposureTuning) {
  return fixture.differentiation?.modifiers ? tuning : undefined;
}

export function shakenPitcher(pitcher: GamePitcher, magnitude?: number): GamePitcher {
  if (!magnitude) return pitcher;
  return {
    ...pitcher,
    modifiers: [
      ...(pitcher.modifiers ?? []),
      { source: 'context', kind: 'cold', magnitude, remainingInnings: 10000 },
    ],
  };
}

function score(player: Player) {
  const value = player.traits?.composure;
  return traitScore(typeof value === 'number' && Number.isFinite(value) ? value : undefined);
}

export function recoverCold(
  state: SubjectForm,
  player: Player | undefined,
  seed: number,
  tuning?: ComposureTuning,
): SubjectForm {
  if (
    !tuning ||
    !player ||
    score(player) <= traitScale.maximum * 0.8 ||
    !state.modifiers.some((item) => item.kind === 'cold')
  )
    return state;
  if (randomFor(seed, `${player.id}/composure-recovery-v1`)() >= tuning.recoveryChance)
    return state;
  return { ...state, modifiers: state.modifiers.filter((item) => item.kind !== 'cold') };
}

/** Reconstructed from scorecard deltas at each scoring event, including inherited runners. */
export function createShakenTracker(seed: number, tuning?: ComposureTuning) {
  const totals = new Map<string, number>();
  const innings = new Map<string, number>();
  const shaken = new Set<string>();
  function observe(
    side: BattingSide,
    inning: number,
    pitcher: Player,
    box: GameBoxScore,
    sequence: number,
  ) {
    if (!tuning) return;
    let activeDelta = 0;
    for (const line of box[side].pitchingAppearances ?? []) {
      const key = `${side}/${line.playerId}`;
      const delta = line.runs - (totals.get(key) ?? 0);
      totals.set(key, line.runs);
      if (delta <= 0) continue;
      const inningKey = `${key}/${inning}`;
      innings.set(inningKey, (innings.get(inningKey) ?? 0) + delta);
      if (line.playerId === pitcher.id) activeDelta += delta;
    }
    const count = innings.get(`${side}/${pitcher.id}/${inning}`) ?? 0;
    if (
      activeDelta &&
      count > 2 &&
      !shaken.has(pitcher.id) &&
      score(pitcher) < traitScale.maximum * 0.3 &&
      randomFor(seed, `${side}/${pitcher.id}/${inning}/${sequence}/shaken-v1`)() <
        tuning.shakenChance
    )
      shaken.add(pitcher.id);
  }
  return {
    has: (id: string) => shaken.has(id),
    magnitude: (id: string) => (shaken.has(id) ? tuning?.shakenMagnitude : undefined),
    observe,
    after(
      before: GameState,
      after: GameState,
      side: BattingSide,
      pitcher: Player,
      box: () => GameBoxScore,
      sequence: number,
    ) {
      if (tuning && after.runs[before.batting] > before.runs[before.batting])
        observe(side, before.inning, pitcher, box(), sequence);
    },
  };
}
