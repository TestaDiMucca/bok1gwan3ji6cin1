import type { ExhibitionTeam, Player } from '#models/exhibition';
import type { GameEjection, GamePitchEvent } from '#models/game-result';
import type { NewQuirkTuning } from '#data/differentiation/new-quirk-tuning';
import { randomFor } from '#helpers/generation/selection';
import { quirkStrength } from './quirks.ts';
import { enforcedStrength } from './enforcer.ts';

const batterOuts = new Set([
  'strikeout',
  'groundout',
  'flyout',
  'lineout',
  'popout',
  'fieldersChoice',
  'doublePlay',
  'triplePlay',
  'foulOut',
  'infieldFly',
  'sacrificeBunt',
  'sacrificeFly',
]);
const pitcherFailures = new Set([
  'single',
  'double',
  'triple',
  'homeRun',
  'walk',
  'hitByPitch',
  'reachedOnError',
]);

/** Check completed appearances only. A runner incident alone cannot trigger a rage ejection. */
export function volatileEjection(input: {
  readonly event: GamePitchEvent;
  readonly batter: Player;
  readonly pitcher: Player;
  readonly enabled: boolean;
  readonly seed: number;
  readonly tuning?: NewQuirkTuning;
  readonly doldrums?: boolean;
  readonly offense?: ExhibitionTeam;
  readonly defense?: ExhibitionTeam;
}): GameEjection | undefined {
  const { event, tuning } = input;
  if (!input.enabled || !tuning || !event.play || event.play.intentionalWalk) return undefined;
  const roles = [
    {
      player: input.batter,
      role: 'batter' as const,
      side: event.batting,
      eligible: batterOuts.has(event.play.outcome),
      team: input.offense,
    },
    {
      player: input.pitcher,
      role: 'pitcher' as const,
      side: event.batting === 'away' ? ('home' as const) : ('away' as const),
      eligible: pitcherFailures.has(event.play.outcome),
      team: input.defense,
    },
  ];
  for (const { player, role, side, eligible, team } of roles) {
    if (!eligible) continue;
    const cold = player.modifiers?.some(
      (m) =>
        m.kind === 'cold' &&
        (!m.source || m.source === 'quirk') &&
        event.inning - 1 < m.remainingInnings,
    );
    const indifferent =
      input.doldrums &&
      player.modifiers?.some(
        (m) => m.kind === 'indifferent' && event.inning - 1 < m.remainingInnings,
      );
    if (!cold && !indifferent) continue;
    const composure = Math.max(0, Math.min(1, ((player.traits?.composure ?? 0) + 1) / 2));
    const strength = team
      ? enforcedStrength(player, 'volatile', team)
      : quirkStrength(player, 'volatile');
    const chance = tuning.volatileChance * strength * (1 - composure);
    if (randomFor(input.seed, `${event.sequence}/volatile/${role}/${player.id}`)() < chance)
      return { side, playerId: player.id, role, reason: 'rage' };
  }
  return undefined;
}
