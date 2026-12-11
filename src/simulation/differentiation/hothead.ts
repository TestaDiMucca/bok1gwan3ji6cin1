import { randomFor } from '#helpers/generation/selection';
import type { PlayerQuirk } from '#models/differentiation';
import type { GameEjection, GamePitchEvent } from '#models/game-result';

export interface HotheadTuning {
  readonly edgeWidth: number;
  readonly chance: number;
}

interface Participant {
  readonly quirks?: readonly PlayerQuirk[];
}

function validateTuning({ edgeWidth, chance }: HotheadTuning) {
  if (
    !Number.isFinite(edgeWidth) ||
    edgeWidth < 0 ||
    !Number.isFinite(chance) ||
    chance < 0 ||
    chance > 1
  )
    throw new Error('Invalid hothead tuning.');
}

function qualifyingRole(pitch: GamePitchEvent['pitch'], edgeWidth: number) {
  const edge = Math.max(Math.abs(pitch.x), Math.abs(pitch.y));
  if (!Number.isFinite(edge) || Math.abs(edge - 1) > edgeWidth) return undefined;
  if (pitch.outcome === 'calledStrike') return 'batter';
  if (pitch.outcome === 'ball' && pitch.countBefore.balls === 3) return 'pitcher';
  return undefined;
}

export function hotheadEjection(input: {
  readonly event: GamePitchEvent;
  readonly batter: Participant;
  readonly pitcher: Participant;
  readonly quirksEnabled: boolean;
  readonly seed: number;
  readonly tuning?: HotheadTuning;
}): GameEjection | undefined {
  const { event, tuning } = input;
  if (!input.quirksEnabled || !tuning) return undefined;
  validateTuning(tuning);
  const role = qualifyingRole(event.pitch, tuning.edgeWidth);
  if (!role) return undefined;
  const batter = role === 'batter';
  const player = batter ? input.batter : input.pitcher;
  if (!player.quirks?.some(({ key }) => key === 'hothead')) return undefined;
  const playerId = batter ? event.batterId : event.pitcherId;
  if (!playerId) return undefined;
  const side = batter ? event.batting : event.batting === 'away' ? 'home' : 'away';
  const random = randomFor(input.seed, `${event.sequence}/hothead-ejection-v1/${side}/${playerId}`);
  return random() < tuning.chance ? { side, playerId, role, reason: 'arguingCall' } : undefined;
}
