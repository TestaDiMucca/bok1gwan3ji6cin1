import type {
  ExhibitionFixture,
  ExhibitionSnapshot,
  ExhibitionTeam,
  Player,
} from '#models/exhibition';

/** Remove private analysis from a public game snapshot. */
export function spectatorSnapshot(snapshot: ExhibitionSnapshot): ExhibitionSnapshot {
  const visible = spectatorFixture(snapshot) as ExhibitionSnapshot;
  if (visible.status !== 'final') return visible;
  const result = { ...visible.result };
  delete result.oppositionEvidence;
  delete result.umpireArguments;
  return { ...visible, result };
}

/** Keep private frozen analysis out of spectator snapshots. */
export function spectatorFixture(fixture: ExhibitionFixture): ExhibitionFixture {
  const visible = { ...fixture };
  if (fixture.umpire) {
    visible.umpireChief = fixture.umpire.chief;
    if (fixture.umpire.crewId) visible.umpireChiefId = fixture.umpire.crewId;
  }
  delete visible.gameModifier;
  delete visible.differentiation;
  delete visible.differentiationPolicy;
  delete visible.discipline;
  delete visible.umpire;
  delete visible.oppositionReports;
  return { ...visible, away: spectatorClub(fixture.away), home: spectatorClub(fixture.home) };
}

function spectatorClub(team: ExhibitionTeam): ExhibitionTeam {
  const visible = { ...team };
  delete visible.modifiers;
  delete visible.managerResearch;
  delete visible.managerPitchingResearch;
  visible.managerQuirks = visible.managerQuirks?.filter(({ key }) => key !== 'signCoordinator');
  if (visible.manager)
    visible.manager = {
      ...visible.manager,
      quirks: visible.manager.quirks?.filter(({ key }) => key !== 'signCoordinator'),
    };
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
      injuryDurationFactor: undefined,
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
