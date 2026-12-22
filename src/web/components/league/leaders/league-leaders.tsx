import { ProvisionalMark } from '#components/statistics/provisional';
import { Link } from 'react-router';
import { teamPath } from '#api/league-path';
import { useLeagueId } from '#hooks/use-league-scope';
import { leagueCopy as copy } from '#copy/en/league';
import {
  requiredBattingAppearances,
  requiredPitchingOuts,
} from '#helpers/statistics/qualification';
import {
  battingAverage,
  earnedRunAverage,
  formatInnings,
  onBasePercentage,
  onBasePlusSlugging,
  whip,
} from '#helpers/statistics/stat-rates';
import type { PlayerSeasonStats, SeasonBatting, SeasonPitching } from '#models/league/league-stats';
import { TeamMark } from '#components/league/team-mark';
import { PlayerLink, rate, StatTable } from '#components/league/player/league-stats';
import { rankLeaders } from './leader-ranking.ts';

type Stat =
  | 'average'
  | 'onBase'
  | 'ops'
  | 'opsPlus'
  | 'hits'
  | 'homeRuns'
  | 'runsBattedIn'
  | 'stolenBases'
  | 'strikeouts'
  | 'whip'
  | 'inningsPitched'
  | 'era';
type PlayerValue = (player: PlayerSeasonStats, clubGames?: number) => number | null;
type Category = {
  stat: Stat;
  read: PlayerValue;
  format?: (value: number) => string;
  ascending?: boolean;
  qualified?: boolean;
};

function battingRate(read: (line: SeasonBatting) => number | null): PlayerValue {
  return ({ batting }, clubGames) =>
    batting &&
    (clubGames === undefined ||
      (batting.plateAppearances !== null &&
        batting.plateAppearances >= requiredBattingAppearances(clubGames)))
      ? read(batting)
      : null;
}

function pitchingRate(read: (line: SeasonPitching) => number | null): PlayerValue {
  return ({ pitching }, clubGames) =>
    pitching && (clubGames === undefined || pitching.outs >= requiredPitchingOuts(clubGames))
      ? read(pitching)
      : null;
}

const batting: readonly Category[] = [
  {
    stat: 'opsPlus',
    read: (p, games) =>
      p.batting &&
      (games === undefined ||
        (p.batting.plateAppearances != null &&
          p.batting.plateAppearances >= requiredBattingAppearances(games)))
        ? (p.opsPlus ?? null)
        : null,
    format: (n) => String(Math.round(n)),
    qualified: true,
  },
  { stat: 'average', read: battingRate(battingAverage), format: rate, qualified: true },
  { stat: 'onBase', read: battingRate(onBasePercentage), format: rate, qualified: true },
  {
    stat: 'ops',
    read: battingRate((line) => onBasePlusSlugging(line, line.totalBases)),
    format: rate,
    qualified: true,
  },
  { stat: 'homeRuns', read: ({ batting }) => batting?.homeRuns || null },
  { stat: 'runsBattedIn', read: ({ batting }) => batting?.runsBattedIn || null },
  { stat: 'hits', read: ({ batting }) => batting?.hits || null },
  { stat: 'stolenBases', read: ({ batting }) => batting?.stolenBases || null },
];

const pitching: readonly Category[] = [
  { stat: 'strikeouts', read: ({ pitching }) => pitching?.strikeouts || null },
  {
    stat: 'era',
    read: pitchingRate(earnedRunAverage),
    format: (value) => value.toFixed(2),
    ascending: true,
    qualified: true,
  },
  {
    stat: 'whip',
    read: pitchingRate(whip),
    format: (value) => value.toFixed(2),
    ascending: true,
    qualified: true,
  },
  { stat: 'inningsPitched', read: ({ pitching }) => pitching?.outs || null, format: formatInnings },
];

export function LeagueLeaders({
  players,
  clubGames,
  discipline,
  teamRows,
}: {
  players: readonly PlayerSeasonStats[];
  clubGames: ReadonlyMap<string, number>;
  discipline: 'batting' | 'pitching';
  teamRows: boolean;
}) {
  const categories = (discipline === 'pitching' ? pitching : batting).filter(
    (c) => !teamRows || c.stat !== 'opsPlus',
  );
  return (
    <>
      {!teamRows && (
        <p className="league-rate-note">
          {discipline === 'pitching' ? copy.pitchingQualification : copy.battingQualification}
        </p>
      )}
      <div className="league-roster-grid">
        {categories.map((category) => (
          <LeaderTable
            key={category.stat}
            category={category}
            players={players}
            clubGames={clubGames}
            teamRows={teamRows}
            discipline={discipline}
            showPosition={!teamRows && discipline === 'batting'}
          />
        ))}
      </div>
    </>
  );
}

function LeaderTable({
  category,
  players,
  clubGames,
  showPosition,
  teamRows,
  discipline,
}: {
  category: Category;
  players: readonly PlayerSeasonStats[];
  clubGames: ReadonlyMap<string, number>;
  showPosition: boolean;
  teamRows: boolean;
  discipline: 'batting' | 'pitching';
}) {
  const leagueId = useLeagueId();
  const { stat, read, format = String, ascending = false, qualified } = category;
  const label = stat === 'strikeouts' ? copy.pitchingStrikeouts : copy.statsColumns[stat][1];
  const entries = players.flatMap((player) => {
    const value = read(player, teamRows ? undefined : (clubGames.get(player.team.id) ?? 0));
    return value === null ? [] : [{ player, value }];
  });
  const { rows, tie } = rankLeaders(entries, ascending);
  const eraUnavailable =
    stat === 'era' && !players.some(({ pitching }) => pitching?.earnedRuns != null);
  const empty = eraUnavailable
    ? copy.earnedRunsUnavailable
    : qualified && !teamRows
      ? copy.noQualifiedPlayers
      : copy.noStats;
  const volume = volumeColumn(discipline, stat);
  const columns = [
    ...(showPosition ? ['position' as const] : []),
    ...(volume ? [volume] : []),
    stat,
  ];
  return (
    <section className={eraUnavailable ? 'league-panel unavailable-stat' : 'league-panel'}>
      <h3>
        {stat === 'opsPlus' ? (
          <Link
            to={`/stats?discipline=hitting&pool=qualified&sort=opsPlus&view=players${leagueId ? `&league=${encodeURIComponent(leagueId)}` : ''}`}
          >
            {label}
          </Link>
        ) : (
          label
        )}
      </h3>
      {rows.length === 0 ? (
        <p>{empty}</p>
      ) : (
        <StatTable label={label} name={teamRows ? copy.team : copy.player} columns={columns}>
          {rows.map(({ player, value }) => (
            <tr key={player.id}>
              <th scope="row">
                {teamRows ? (
                  <Link
                    to={teamPath(player.team, leagueId)}
                    title={player.team.name}
                    className="schedule-club-mark"
                  >
                    <TeamMark team={player.team} />
                    {player.team.name}
                  </Link>
                ) : (
                  <>
                    <span className="schedule-club-mark">
                      <TeamMark team={player.team} />
                      <PlayerLink player={player} showNickname={false} />
                    </span>{' '}
                    <span className="league-record">{player.team.abbreviation}</span>
                  </>
                )}
              </th>
              {showPosition && <td>{player.position ?? '–'}</td>}
              {volume && <td>{leaderVolume(player, volume)}</td>}
              <td>
                {format(value)}
                {stat === 'opsPlus' && player.opsPlusProvisional && <ProvisionalMark />}
              </td>
            </tr>
          ))}
          {tie && (
            <tr className="leader-tie">
              <th scope="row" colSpan={1 + Number(showPosition) + Number(Boolean(volume))}>
                {copy.tiedPlayers(tie.hidden)}
              </th>
              <td>{format(tie.cutoff)}</td>
            </tr>
          )}
        </StatTable>
      )}
    </section>
  );
}

function volumeColumn(
  discipline: 'batting' | 'pitching',
  stat: Stat,
): 'atBats' | 'inningsPitched' | undefined {
  return discipline === 'batting'
    ? 'atBats'
    : stat === 'inningsPitched'
      ? undefined
      : 'inningsPitched';
}

function leaderVolume(player: PlayerSeasonStats, volume: 'atBats' | 'inningsPitched') {
  return volume === 'atBats'
    ? (player.batting?.atBats ?? '–')
    : player.pitching
      ? formatInnings(player.pitching.outs)
      : '–';
}
