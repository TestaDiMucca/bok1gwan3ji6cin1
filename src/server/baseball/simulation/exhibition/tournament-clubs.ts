import { clubNicknames, locationNames } from '#data/generation/name-pools';
import { pickAbbreviation } from '#helpers/generation/abbreviation';
import { randomFor, sampleDistinct } from '#helpers/generation/selection';
import type { ClubStyle } from '#models/league/league';
import { clubStyles } from '#data/generation/league-defaults';
import type { LeagueSeed } from '#server/world/seeding/league';
import { generateRoster } from '#server/world/seeding/players/roster';

export type TournamentClub = LeagueSeed['rosters'][number];

const styles = Object.keys(clubStyles) as ClubStyle[];
const combinations = locationNames.flatMap((location) =>
  clubNicknames.map((nickname) => ({ location, nickname })),
);

/** Generates distinct standalone clubs for the exhibition tournament, best seed first. */
export function generateTournamentClubs(seed: number, count: number): TournamentClub[] {
  const picks = sampleDistinct(combinations, count, randomFor(seed, 'tournament-clubs'));
  const used = new Set<string>();
  return picks.map(({ location, nickname }, index) => {
    const name = `${location.name} ${nickname}`;
    const abbreviation = pickAbbreviation(name, (value) => used.has(value), `T${index + 1}`);
    used.add(abbreviation);
    const style = styles[index % styles.length];
    const team = {
      id: `exhibition-${index + 1}`,
      name,
      location: location.name,
      abbreviation,
      leagueId: 'exhibition',
      timeZone: 'UTC',
    };
    return {
      team,
      divisionName: 'Exhibition',
      park: `${location.name} Ballpark`,
      style,
      ...generateRoster({ teamId: team.id, seed: seed + index, style }),
    };
  });
}
