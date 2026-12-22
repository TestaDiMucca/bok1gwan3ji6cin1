import type { BattingSide, BattedBall, ContactOutcome } from '#models/game-result';
import type { ExhibitionFixture } from '#models/exhibition';
import type { FrozenParkContext } from '#models/park';
import type { GameModifierEffects, GameModifierKind } from '#models/game-modifiers';
import { parkWallRadius } from '#helpers/parks/geometry';

export function parkQuirkStrength(context: FrozenParkContext | undefined, key: string): number {
  if (key === 'triplesAlley' && context?.layout?.anchors) return 0;
  const strength = context?.quirks.find((quirk) => quirk.key === key)?.strength ?? 0;
  return Math.max(0, Math.min(1, strength));
}

export function applyParkWall(
  context: FrozenParkContext | undefined,
  outcome: ContactOutcome,
  contact: BattedBall,
): { readonly outcome: ContactOutcome; readonly contact: BattedBall } {
  if (!context || contact.kind === 'groundBall' || contact.kind === 'popup') {
    return { outcome, contact };
  }
  const clearsWall = Math.hypot(contact.x, contact.y) >= parkWallRadius(context, contact);

  if (clearsWall) {
    const unfielded = { ...contact };
    delete unfielded.fielder;
    delete unfielded.fielding;
    delete unfielded.forceRace;
    return { outcome: 'homeRun', contact: unfielded };
  }
  if (outcome === 'homeRun') {
    const unfielded = { ...contact };
    delete unfielded.fielding;
    delete unfielded.forceRace;
    delete unfielded.fielder;
    // This is an in-play candidate. The caller must still resolve the defensive race.
    return { outcome: 'flyout', contact: unfielded };
  }
  return { outcome, contact };
}

export function homeParkModifierEffects(
  fixture: ExhibitionFixture,
  batting: BattingSide,
  effects?: GameModifierEffects,
): GameModifierEffects | undefined {
  const context = fixture.parkContext;
  const strength = context?.quirks.find(({ key }) => key === 'passionateFans')?.strength;
  if (batting !== 'home' || !context || strength === undefined) return effects;

  const scale =
    1 + Math.max(0, Math.min(1, strength)) * (context.policy.passionateFansContactScale - 1);
  const contactScale = Math.min(
    context.policy.maximumContactScale,
    Math.max(0, (effects?.contactScale ?? 1) * scale),
  );
  return { ...effects, contactScale };
}

export function suppressesParkWeather(
  context: FrozenParkContext | undefined,
  kind: GameModifierKind,
): boolean {
  const weatherKind = kind === 'windyDay' || kind === 'rainyDay' ? kind : undefined;
  return Boolean(
    weatherKind &&
    context?.quirks.some(({ key }) => key === 'domed') &&
    context.policy.suppressedWeatherModifiers.includes(weatherKind),
  );
}
