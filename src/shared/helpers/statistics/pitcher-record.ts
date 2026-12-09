import type { PitchingDecisions } from '#models/game-result';
import type { PitcherRecord } from '#models/league/league-stats';

export function recordForAppearance(decisions: PitchingDecisions, id: string): PitcherRecord {
  return {
    wins: Number(decisions.winningPitcherId === id),
    losses: Number(decisions.losingPitcherId === id),
    saves: Number(decisions.savePitcherId === id),
    holds: Number(decisions.holdPitcherIds.includes(id)),
  };
}
