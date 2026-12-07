import { leagueTuningProfiles, type LeagueTuningId } from '#data/simulation/league-tuning';
import type { ExhibitionFixture, ExhibitionTeam } from '#models/exhibition';
import type { LeagueRules, LeagueTeamDetail } from '#models/league';
import type { PitchingMatchup } from '#simulation/decisions/pitching';

interface ClubGame {
  readonly roster: Pick<LeagueTeamDetail, 'team' | 'lineup' | 'rotation' | 'park'>;
  readonly gameNumber: number;
}

interface LeagueGame {
  readonly away: ClubGame;
  readonly home: ClubGame;
  readonly seed: number;
  readonly rules: LeagueRules;
  readonly phase: 'regular' | 'postseason';
  readonly tuningProfile: LeagueTuningId;
}

export function leagueGameInputs({ away, home, seed, rules, phase, tuningProfile }: LeagueGame) {
  const awayTeam = gameTeam(away);
  const homeTeam = gameTeam(home);
  const fixture: ExhibitionFixture = {
    seed, park: home.roster.park, away: awayTeam, home: homeTeam,
    rules: {
      regulationInnings: rules.regulationInnings,
      designatedHitter: rules.designatedHitter,
      automaticRunner: phase === 'regular' ? rules.regularSeasonAutomaticRunner : rules.postseasonAutomaticRunner,
    },
  };
  const pitchers: PitchingMatchup = { away: awayTeam.startingPitcher.repertoire, home: homeTeam.startingPitcher.repertoire };
  return { fixture, pitchers, tuning: leagueTuningProfiles[tuningProfile] };
}

function gameTeam({ roster, gameNumber }: ClubGame) {
  if (!Number.isSafeInteger(gameNumber) || gameNumber < 1 || roster.rotation.length === 0) {
    throw new Error('A league game requires a positive club game number and a starting rotation.');
  }
  const slot = (gameNumber - 1) % roster.rotation.length;
  return { ...roster.team, lineup: roster.lineup, startingPitcher: roster.rotation[slot] } satisfies ExhibitionTeam;
}
