import type { PlayerOrigin } from '#models/birthplace';
import { hostTimeZone } from '#server/worlds/host-time-zone';
import { seasonFormat } from '#simulation/league/season-format';
import {
  clubStyles,
  defaultLeagueRules,
  defaultLeagueTuning,
} from '#data/generation/league-defaults';
import { clubNicknames, coastalLocations, locationNames } from '#data/generation/name-pools';
import { generateLocations } from '#helpers/generation/names';
import { randomFor, sampleDistinct } from '#helpers/generation/selection';
import type {
  ClubStyle,
  LeagueOverview,
  LeaguePreset,
  LeagueTeamDetail,
  SchedulingMode,
  SeasonPreset,
} from '#models/league/league';
import { generateRoster } from '#server/seeding/players/roster';

export interface LeagueSeedOptions {
  readonly seed: number;
  readonly quirkRatings?: boolean;
  readonly preset: SeasonPreset;
  readonly league?: LeaguePreset;
  readonly mode?: SchedulingMode;
  readonly openingDate?: string;
  readonly monthlyCalendar?: 'recurring-v1';
  readonly calendarTimeZone?: string;
  readonly originFor?: (id: string) => PlayerOrigin | undefined;
}

export interface LeagueSeed extends LeagueOverview {
  readonly seed: number;
  readonly tuningProfile: typeof defaultLeagueTuning;
  readonly rosters: readonly SeededTeam[];
}

type SeededTeam = Omit<LeagueTeamDetail, 'nextGames' | 'recentResults'>;

export function generateLeague({
  seed,
  preset,
  league: leagueId = 'continental',
  mode = 'constant',
  openingDate,
  monthlyCalendar,
  calendarTimeZone = hostTimeZone(),
  quirkRatings = true,
  originFor,
}: LeagueSeedOptions): LeagueSeed {
  const coastal = leagueId === 'coastal';
  const divisionNames = coastal ? ['Harbor', 'Sound'] : ['North', 'South'];
  const clubsPerDivision = coastal ? 6 : 5;
  const totalClubs = divisionNames.length * clubsPerDivision;
  const locations = generateLocations(
    coastal ? coastalLocations : locationNames,
    totalClubs,
    randomFor(seed, 'locations'),
  );
  const nicknames = sampleDistinct(clubNicknames, totalClubs, randomFor(seed, 'club-names'));
  const rosters: SeededTeam[] = [];
  const divisions = divisionNames.map((name, divisionIndex) => {
    const id = coastal ? `${leagueId}-${name.toLowerCase()}` : name.toLowerCase();
    const available = Object.keys(clubStyles) as ClubStyle[];
    const styles = sampleDistinct(available, available.length, randomFor(seed, id));
    if (coastal) styles.push(styles[0]);
    const teams = styles.map((style, clubIndex) => {
      const index = divisionIndex * clubsPerDivision + clubIndex;
      const location = locations[index];
      const team = {
        id: `${id}-${clubIndex + 1}`,
        name: `${location.name} ${nicknames[index]}`,
        location: location.name,
        abbreviation: location.abbreviation,
        leagueId,
        timeZone: calendarTimeZone,
      };
      rosters.push({
        team,
        divisionName: name,
        park: `${location.name} Ballpark`,
        style,
        ...generateRoster({ teamId: team.id, seed, style, quirkRatings, originFor }),
      });
      return team;
    });
    return { id, name, teams };
  });

  return {
    id: leagueId,
    name: coastal ? 'Coastal Baseball League' : 'Continental Baseball League',
    accent: coastal ? 'coast' : 'forest',
    seed,
    tuningProfile: defaultLeagueTuning,
    divisions,
    rosters,
    season: {
      id: `${leagueId}-1`,
      number: 1,
      preset,
      mode,
      openingDate,
      calendarTimeZone,
      rules: {
        ...defaultLeagueRules,
        regularSeasonAutomaticRunner: !coastal,
        ...(monthlyCalendar && { monthlyCalendar }),
      },
      schedulePublished: false,
      format: seasonFormat(preset),
    },
  };
}
