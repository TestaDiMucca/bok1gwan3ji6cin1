import type { ExhibitionFixture, ExhibitionTeam, Player } from '#models/exhibition';

/** Keep private frozen analysis out of spectator snapshots. */
export function spectatorFixture(fixture: ExhibitionFixture): ExhibitionFixture {
  if (!fixture.differentiation && !fixture.gameModifier) return fixture;
  const visible = { ...fixture };
  delete visible.gameModifier;
  if (!fixture.differentiation) return visible;
  delete visible.differentiation;
  delete visible.differentiationPolicy;
  return { ...visible, away: spectatorClub(fixture.away), home: spectatorClub(fixture.home) };
}

function spectatorClub(team: ExhibitionTeam): ExhibitionTeam {
  const visible = { ...team };
  delete visible.modifiers;
  delete visible.managerResearch;
  delete visible.managerPitchingResearch;
  const player = <T extends Player>(original: T): T => {
    const profile = { ...original };
    const boost = original.modifiers?.find(({ source }) => source === 'civic');
    if (boost?.civicSupporter) {
      Object.assign(profile, {
        civicBoost: { supporter: boost.civicSupporter, throughInning: boost.remainingInnings },
      });
    }
    Object.assign(profile, {
      modifiers: undefined,
      superUtilityActive: undefined,
      pepTalk: undefined,
      seasonAppearances: undefined,
      recentProduction: undefined,
    });
    return profile;
  };
  return {
    ...visible,
    lineup: team.lineup.map(player),
    startingPitcher: player(team.startingPitcher),
    ...(team.available && {
      available: {
        bench: team.available.bench.map(player),
        relief: team.available.relief.map(player),
      },
    }),
  };
}
