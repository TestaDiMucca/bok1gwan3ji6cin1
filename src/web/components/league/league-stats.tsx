import { leaguePath, teamPath } from '#api/league-path';
import { leagueCopy as copy } from '#copy/en/league';
import { playoffCopy } from '#copy/en/playoffs';
import type { ClubStanding, DivisionStandings, PlayerSeasonStats, SeasonBatting, SeasonPitching } from '#models/league-stats';
import type { PlayerTraits } from '#models/player-profile';
import type { ReactNode } from 'react';
import { battingAverage, earnedRunAverage, formatInnings, onBasePercentage, onBasePlusSlugging, whip } from '#helpers/stat-rates';
import { useLeagueId } from '#hooks/use-league-scope';

type Column = keyof typeof copy.statsColumns;

export function StatTable({ label, name, columns, children }: {
  label: string; name: string; columns: readonly Column[]; children: ReactNode;
}) {
  return (
    <div className="table-scroll">
      <table className="season-stats" aria-label={label}>
        <thead><tr><th scope="col">{name}</th>{columns.map((column) => {
          const [short, long] = copy.statsColumns[column];
          return <th scope="col" key={column}><abbr title={long}>{short}</abbr></th>;
        })}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function rate(value: number | null): string {
  return value === null ? '–' : value.toFixed(3).replace(/^0\./, '.');
}

export function StandingsTables({ divisions }: { divisions: readonly DivisionStandings[] }) {
  const leagueId = useLeagueId();
  const playoffsSet = divisions.some(({ clubs }) => clubs.some(({ playoffSeed }) => playoffSeed !== undefined));
  const columns: Column[] = ['wins', 'losses', 'percentage', 'gamesBack', 'runsFor', 'runsAgainst'];
  if (playoffsSet) columns.push('playoffSeed');

  return (
    <div className="league-sections">
      {divisions.map(({ id, name, clubs }) => (
        <section className="league-panel" key={id}>
          <h3>{name}</h3>
          <StatTable label={name} name={copy.team} columns={columns}>
            {clubs.map(({ team, wins, losses, percentage, gamesBack, runsFor, runsAgainst, playoffSeed }) => (
              <tr key={team.id}>
                <th scope="row"><a href={teamPath(team, leagueId)}>{team.name}</a></th>
                <td>{wins}</td><td>{losses}</td><td>{percentage === null ? '–' : rate(percentage)}</td>
                <td>{gamesBack === 0 ? '–' : gamesBack}</td><td>{runsFor}</td><td>{runsAgainst}</td>
                {playoffsSet && <td><StandingSeed seed={playoffSeed} /></td>}
              </tr>
            ))}
          </StatTable>
        </section>
      ))}
    </div>
  );
}

function StandingSeed({ seed }: { seed: ClubStanding['playoffSeed'] }) {
  const leagueId = useLeagueId();
  if (!seed) return '–';
  const reason = seed.tiebreak ? ` · ${playoffCopy.tiebreak(playoffCopy.reasons[seed.tiebreak])}` : '';
  const label = `${playoffCopy.seed(seed.seed)} · ${playoffCopy.berth[seed.berth]}${reason}`;
  return <a href={leaguePath(leagueId, '/playoffs')} aria-label={label} title={label}>{seed.seed}</a>;
}

export function PlayerLink({ player }: { player: { id: string; name: string } }) {
  const leagueId = useLeagueId();
  return <a href={leaguePath(leagueId, `/players/${encodeURIComponent(player.id)}`)}>{player.name}</a>;
}

const traitKeys = ['strength', 'speed', 'reads', 'riskAppetite'] as const;

export function PlayerTraitsSummary({ traits }: { traits?: PlayerTraits }) {
  const entries = traitKeys.flatMap((key) => {
    const rating = traits?.[key];
    return typeof rating === 'number' && Number.isFinite(rating) ? [{ key, score: Math.round((Math.max(-1, Math.min(1, rating)) + 1) * 5) }] : [];
  });
  if (entries.length === 0) return null;
  return <section className="league-panel" aria-labelledby="player-traits-heading">
    <h3 id="player-traits-heading">{copy.playerTraits}</h3>
    <dl className="league-player-traits">
      {entries.map(({ key, score }) => <div key={key}>
        <dt>{copy.traits[key]}</dt>
        <dd>{copy.traitScore(score)}{key === 'riskAppetite' && <> · {riskAppetite(score)}</>}</dd>
      </div>)}
    </dl>
  </section>;
}

function riskAppetite(score: number) {
  if (score <= 3) return copy.riskAppetites.cautious;
  if (score >= 7) return copy.riskAppetites.aggressive;
  return copy.riskAppetites.balanced;
}

export function PlayerStats({ player }: { player: PlayerSeasonStats }) {
  const { batting, pitching } = player;
  return <section className="league-panel">
    {batting && <PlayerBatting batting={batting} />}
    {pitching && <PlayerPitching pitching={pitching} />}
  </section>;
}

function PlayerBatting({ batting }: { batting: SeasonBatting }) {
  return <>
    <h3>{copy.battingStats}</h3>
    <StatTable label={copy.battingStats} name={copy.seasonScope} columns={[
      'games', 'plateAppearances', 'atBats', 'runs', 'hits', 'homeRuns', 'runsBattedIn', 'walks', 'strikeouts',
      'hitByPitch', 'sacrificeBunts', 'sacrificeFlies', 'groundedIntoDoublePlay', 'stolenBases', 'caughtStealing', 'average', 'onBase', 'ops',
    ]}>
      <tr>
        <th scope="row">{copy.regularSeason}</th><td>{batting.games}</td><td>{batting.plateAppearances ?? '–'}</td>
        <td>{batting.atBats}</td><td>{batting.runs}</td>
        <td>{batting.hits}</td><td>{batting.homeRuns}</td><td>{batting.runsBattedIn}</td><td>{batting.walks}</td>
        <td>{batting.strikeouts}</td><td>{batting.hitByPitch ?? '–'}</td><td>{batting.sacrificeBunts ?? '–'}</td>
        <td>{batting.sacrificeFlies ?? '–'}</td><td>{batting.groundedIntoDoublePlay ?? '–'}</td>
        <td>{batting.stolenBases ?? '–'}</td><td>{batting.caughtStealing ?? '–'}</td>
        <td>{rate(battingAverage(batting))}</td><td>{rate(onBasePercentage(batting))}</td><td>{rate(onBasePlusSlugging(batting, batting.totalBases))}</td>
      </tr>
    </StatTable>
  </>;
}

function PlayerPitching({ pitching }: { pitching: SeasonPitching }) {
  return <>
    <h3>{copy.pitchingStats}</h3>
    <StatTable label={copy.pitchingStats} name={copy.seasonScope} columns={[
      'starts', 'inningsPitched', 'hits', 'runs', 'earnedRuns', 'walks', 'strikeouts', 'hitBatters', 'pitches', 'whip', 'era',
    ]}>
      <tr>
        <th scope="row">{copy.regularSeason}</th><td>{pitching.starts}</td><td>{formatInnings(pitching.outs)}</td>
        <td>{pitching.hits}</td><td>{pitching.runs}</td><td>{pitching.earnedRuns ?? '–'}</td>
        <td>{pitching.walks}</td><td>{pitching.strikeouts}</td><td>{pitching.hitBatters ?? '–'}</td><td>{pitching.pitches}</td>
        <td>{whip(pitching)?.toFixed(2) ?? '–'}</td><td>{earnedRunAverage(pitching)?.toFixed(2) ?? '–'}</td>
      </tr>
    </StatTable>
  </>;
}
