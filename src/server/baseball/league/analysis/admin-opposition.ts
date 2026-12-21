import type { ExhibitionFixture } from '#models/exhibition';
import type { GameResult } from '#models/game-result';
import type { AdminOppositionSummary } from '#models/opposition-report';
import {
  battingMatchup,
  interpretOpposition,
  oppositionCoach,
  pitchingMatchup,
} from '#simulation/decisions/opposition';
import { battingHand } from '#helpers/batting-hand';

/** Produce the same estimates used by the alignment decision for an authorized viewer. */
export function adminOpposition(
  fixture: ExhibitionFixture,
  result?: GameResult,
): AdminOppositionSummary[] {
  return (['away', 'home'] as const).flatMap((against) => {
    const report = fixture.oppositionReports?.[against];
    if (!report) return [];
    const defense = fixture[against === 'away' ? 'home' : 'away'];
    const coach = oppositionCoach(defense, 'bench').adaptability;
    const manager = (defense.managerStrategy?.traits ?? defense.manager?.traits)?.adaptability ?? 0;
    return [
      {
        against,
        cutoff: report.cutoff,
        batting: {
          pitcher: defense.startingPitcher.name,
          opportunities: report.pitchers?.[defense.startingPitcher.id]?.opportunities ?? 0,
          matchup: battingMatchup(report, defense.startingPitcher.id, fixture[against]),
          ...(result?.oppositionEvidence?.[against]?.[defense.startingPitcher.id] && {
            current: battingMatchup(
              report,
              defense.startingPitcher.id,
              fixture[against],
              result.oppositionEvidence[against][defense.startingPitcher.id],
            ),
          }),
        },
        players: Object.entries(report.players).map(([id, player]) => {
          const observed = result?.oppositionEvidence?.[against]?.[id];
          const right = battingHand(player, defense.startingPitcher.throws) === 'right';
          return {
            id,
            name: player.name,
            season: player.season,
            pregame: interpretOpposition(player, undefined, right, coach, manager),
            pitchingAdjustment: pitchingMatchup(player, observed, right, defense),
            ...(observed && {
              observed,
              current: interpretOpposition(player, observed, right, coach, manager),
            }),
          };
        }),
      },
    ];
  });
}
