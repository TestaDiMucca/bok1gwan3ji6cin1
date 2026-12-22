import { randomFor, randomInteger } from '#helpers/generation/selection';
import type { LineupPlayer } from '#models/exhibition';
import type { PitchOffering, PitchRepertoire } from '#models/player-profile';
import { pitchTypes, type PitchKind } from '#models/pitch-types';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';

/** Version one uses frozen player evidence and an identity seed. */
export function emergencyArsenal(player: LineupPlayer): PitchRepertoire {
  const draw = randomFor(1, `emergency-arsenal-v1/${player.id}`);
  const arm = boundedRating(player.fieldingProfile?.arm);
  const positions = player.trainedPositions ?? [
    player.position,
    ...(player.secondaryPositions ?? []),
  ];
  // Long or demanding throws slightly increase the chance of a strong hard pitch.
  const demanding = positions.some((position) => ['C', 'SS', '3B', 'RF'].includes(position));
  // Two draws keep most hard pitches near the middle of the supported range.
  const hard = Math.round(
    Math.max(55, Math.min(92, 73.5 + (draw() + draw() - 1) * 14 + arm * 7 + (demanding ? 1 : 0))),
  );
  // Most position players use two pitches. A third pitch is uncommon.
  const countDraw = draw();
  const count = countDraw < 0.12 ? 1 : countDraw < 0.85 ? 2 : 3;
  // A rare knuckleball replaces the usual hard pitch.
  const rare = draw() < 0.01;
  const hardKind: PitchKind = draw() < 0.12 ? 'sinker' : 'fastball';
  const kinds: PitchKind[] = [rare ? 'knuckleball' : hardKind];
  if (count > 1)
    kinds.push(
      rare ? 'fastball' : (['changeup', 'slider', 'curveball'] as const)[randomInteger(draw, 0, 2)],
    );
  if (count > 2) {
    const others = (['changeup', 'slider', 'curveball'] as const).filter(
      (kind) => !kinds.includes(kind),
    );
    kinds.push(others[randomInteger(draw, 0, others.length - 1)]);
  }
  // Keep one pitch prominent while allowing a secondary to lead the mix.
  const share = count === 1 ? 1 : 0.5 + draw() * 0.3;
  const lead = !rare && count > 1 && draw() < 0.2 ? 1 : 0;
  const pitches = kinds.map((kind, index): PitchOffering => ({
    kind,
    velocity:
      index === 0 && !rare
        ? hard
        : Math.max(
            45,
            Math.min(105, hard + pitchTypes[kind].referenceMph - 93 + randomInteger(draw, -2, 2)),
          ),
    usage: index === lead ? share : (1 - share) / (count - 1),
    // Most position-player pitches have below-average quality.
    quality: Math.round((draw() * 1.2 - 0.8) * 100) / 100,
  }));
  return pitches as unknown as PitchRepertoire;
}
