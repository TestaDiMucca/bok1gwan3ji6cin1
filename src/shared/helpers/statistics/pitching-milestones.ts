import type { GameForfeit, PitchingAppearance, TeamBoxScore } from '#models/game-result';

export interface IndividualPitchingMilestones {
  readonly pitcherId: string;
  readonly completeGame: true;
  readonly shutout: boolean;
}

export function individualPitchingMilestones(
  team: TeamBoxScore,
  opponent: TeamBoxScore,
  forfeit?: GameForfeit,
): IndividualPitchingMilestones | null | undefined {
  if (forfeit) return null;
  const appearances = team.pitchingAppearances;
  if (!appearances) return undefined;
  if (!appearancesCoverTeamTotals(team, appearances)) return undefined;
  if (appearances.length !== 1) return null;

  const [appearance] = appearances;
  if (!appearance.started || !participated(appearance) || appearance.outs !== team.pitching.outs)
    return null;

  return {
    pitcherId: appearance.playerId,
    completeGame: true,
    shutout: opponent.runs === 0,
  };
}

function appearancesCoverTeamTotals(
  team: TeamBoxScore,
  appearances: readonly PitchingAppearance[],
) {
  const statistics = ['outs', 'pitches', 'hits', 'runs', 'walks', 'strikeouts'] as const;
  return statistics.every((statistic) => {
    const total = team.pitching[statistic];
    if (!Number.isFinite(total)) return false;
    let sum = 0;
    for (const appearance of appearances) {
      const value = appearance[statistic];
      if (!Number.isFinite(value)) return false;
      sum += value;
    }
    return sum === total;
  });
}

function participated(appearance: PitchingAppearance) {
  return Boolean(
    appearance.pitches ||
    appearance.outs ||
    appearance.hits ||
    appearance.runs ||
    appearance.walks ||
    appearance.strikeouts ||
    appearance.details.battersFaced ||
    appearance.details.hitBatters ||
    appearance.details.wildPitches ||
    appearance.details.balks ||
    appearance.details.pickoffs,
  );
}
