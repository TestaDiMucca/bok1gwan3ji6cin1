import { useState } from 'react';
import { TabBlock } from '#components/tab-block';
import { leagueCopy as copy } from '#copy/en/league';
import { battingAverage, earnedRunAverage, formatInnings, onBasePercentage, onBasePlusSlugging, whip } from '#helpers/stat-rates';
import type { PlayerSeasonStats, SeasonBatting, SeasonPitching } from '#models/league-stats';
import { PlayerLink, rate, StatTable } from './league-stats.tsx';
import { rankLeaders } from './leader-ranking.ts';

type Stat = 'average' | 'onBase' | 'ops' | 'hits' | 'homeRuns' | 'runsBattedIn' | 'stolenBases' | 'strikeouts' | 'whip' | 'inningsPitched' | 'era';
type PlayerValue = (player: PlayerSeasonStats, clubGames: number) => number | null;
type Category = { stat: Stat; read: PlayerValue; format?: (value: number) => string; ascending?: boolean; qualified?: boolean };

function battingRate(read: (line: SeasonBatting) => number | null): PlayerValue {
  return ({ batting }, clubGames) => batting && batting.plateAppearances !== null && batting.plateAppearances >= Math.round(3.1 * clubGames) ? read(batting) : null;
}

function pitchingRate(read: (line: SeasonPitching) => number | null): PlayerValue {
  return ({ pitching }, clubGames) => pitching && pitching.outs >= clubGames * 3 ? read(pitching) : null;
}

const batting: readonly Category[] = [
  { stat: 'average', read: battingRate(battingAverage), format: rate, qualified: true },
  { stat: 'onBase', read: battingRate(onBasePercentage), format: rate, qualified: true },
  { stat: 'ops', read: battingRate((line) => onBasePlusSlugging(line, line.totalBases)), format: rate, qualified: true },
  { stat: 'homeRuns', read: ({ batting }) => batting?.homeRuns || null },
  { stat: 'runsBattedIn', read: ({ batting }) => batting?.runsBattedIn || null },
  { stat: 'hits', read: ({ batting }) => batting?.hits || null },
  { stat: 'stolenBases', read: ({ batting }) => batting?.stolenBases || null },
];

const pitching: readonly Category[] = [
  { stat: 'strikeouts', read: ({ pitching }) => pitching?.strikeouts || null },
  { stat: 'era', read: pitchingRate(earnedRunAverage), format: (value) => value.toFixed(2), ascending: true, qualified: true },
  { stat: 'whip', read: pitchingRate(whip),
    format: (value) => value.toFixed(2), ascending: true, qualified: true },
  { stat: 'inningsPitched', read: ({ pitching }) => pitching?.outs || null, format: formatInnings },
];

export function LeagueLeaders({ players, clubGames }: { players: readonly PlayerSeasonStats[]; clubGames: ReadonlyMap<string, number> }) {
  const [selected, select] = useState<'batting' | 'pitching'>('batting');
  return <TabBlock label={copy.playerLeaders} selected={selected} onSelect={select} tabs={[
    { id: 'batting', label: copy.battingStats, content: <LeaderGroup categories={batting} players={players} clubGames={clubGames} /> },
    { id: 'pitching', label: copy.pitchingStats, content: <LeaderGroup categories={pitching} players={players} clubGames={clubGames} pitcher /> },
  ]} />;
}

function LeaderGroup({ categories, players, clubGames, pitcher = false }: {
  categories: readonly Category[]; players: readonly PlayerSeasonStats[]; clubGames: ReadonlyMap<string, number>; pitcher?: boolean;
}) {
  return <>
    <p className="league-rate-note">{pitcher ? copy.pitchingQualification : copy.battingQualification}</p>
    <div className="league-roster-grid">
      {categories.map((category) => <LeaderTable key={category.stat} category={category} players={players} clubGames={clubGames} showPosition={!pitcher} />)}
    </div>
  </>;
}

function LeaderTable({ category, players, clubGames, showPosition }: {
  category: Category; players: readonly PlayerSeasonStats[]; clubGames: ReadonlyMap<string, number>; showPosition: boolean;
}) {
  const { stat, read, format = String, ascending = false, qualified } = category;
  const label = stat === 'strikeouts' ? copy.pitchingStrikeouts : copy.statsColumns[stat][1];
  const entries = players.flatMap((player) => {
    const value = read(player, clubGames.get(player.team.id) ?? 0);
    return value === null ? [] : [{ player, value }];
  });
  const { rows, tie } = rankLeaders(entries, ascending);
  const eraUnavailable = stat === 'era' && !players.some(({ pitching }) => pitching?.earnedRuns != null);
  const empty = eraUnavailable ? copy.earnedRunsUnavailable : qualified ? copy.noQualifiedPlayers : copy.noStats;
  return <section className={eraUnavailable ? 'league-panel unavailable-stat' : 'league-panel'}>
    <h3>{label}</h3>
    {rows.length === 0 ? <p>{empty}</p> : (
      <StatTable label={label} name={copy.player} columns={showPosition ? ['position', stat] : [stat]}>
        {rows.map(({ player, value }) => <tr key={player.id}>
          <th scope="row"><PlayerLink player={player} /> <span className="league-record">{player.team.abbreviation}</span></th>
          {showPosition && <td>{player.position ?? '–'}</td>}<td>{format(value)}</td>
        </tr>)}
        {tie && <tr className="leader-tie"><th scope="row" colSpan={showPosition ? 2 : 1}>{copy.tiedPlayers(tie.hidden)}</th><td>{format(tie.cutoff)}</td></tr>}
      </StatTable>
    )}
  </section>;
}
