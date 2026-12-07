import { scoreCopy as copy } from '#copy/en/exhibition';
import { battingAverage, earnedRunAverage, formatInnings, onBasePercentage, onBasePlusSlugging } from '#helpers/stat-rates';
import type { ExhibitionTeam } from '#models/exhibition';
import type { BatterBoxDetails, BattingLine, TeamBoxScore } from '#models/game-result';
import { BattingNotes, PitchingNotes, StatValue } from './game-box-notes.tsx';

const battingColumns = ['atBats', 'runs', 'hits', 'runsBattedIn', 'walks', 'strikeouts'] as const;
const pitchingColumns = ['inningsPitched', 'hits', 'runs', 'earnedRuns', 'walks', 'strikeouts', 'homeRuns', 'era'] as const;

export function TeamBoxTables({ team, score, activeBatter }: { team: ExhibitionTeam; score: TeamBoxScore; activeBatter?: string }) {
  return <div className="game-box-tables">
    <BattingTable team={team} score={score} activeBatter={activeBatter} />
    <PitchingTable team={team} score={score} />
  </div>;
}

function BattingTable({ team, score, activeBatter }: { team: ExhibitionTeam; score: TeamBoxScore; activeBatter?: string }) {
  const players = new Map(team.lineup.map((player) => [player.id, player]));
  const totals = { atBats: 0, runs: 0, hits: 0, runsBattedIn: 0, walks: 0, strikeouts: 0 };
  const details = score.details?.batting;
  for (const line of score.batting) {
    for (const key of battingColumns) totals[key] += line[key];
  }
  const totalsDetails = battingDetailsTotals(details);

  return <div className="team-stats">
    <div className="table-scroll">
      <table className="game-box-table">
        <caption>{copy.batting(team.abbreviation)}</caption>
        <thead><tr>
          <th scope="col">{copy.batter}</th>
          {battingColumns.map((key) => <th key={key} scope="col">{copy.columns[key]}</th>)}
          <th scope="col"><abbr title={copy.averageHelp}>{copy.average}</abbr></th>
          <th scope="col"><abbr title={copy.onBaseHelp}>{copy.onBase}</abbr></th>
          <th scope="col"><abbr title={copy.opsHelp}>{copy.ops}</abbr></th>
        </tr></thead>
        <tbody>{score.batting.map((line) => {
          const player = players.get(line.playerId);
          const atBat = line.playerId === activeBatter;
          return <tr key={line.playerId} className={atBat ? 'box-score-at-bat' : undefined}>
            <th scope="row" aria-current={atBat ? 'true' : undefined}>
              {player?.name} <span className="box-score-position">{player?.position}</span>
            </th>
            <BattingCells line={line} details={details?.[line.playerId]} />
          </tr>;
        })}</tbody>
        <tfoot><tr><th scope="row">{copy.totals}</th><BattingCells line={totals} details={totalsDetails} /></tr></tfoot>
      </table>
    </div>
    <p className="team-contact">{copy.gameRates}</p>
    <BattingNotes team={team} score={score} />
  </div>;
}

function PitchingTable({ team, score }: { team: ExhibitionTeam; score: TeamBoxScore }) {
  const { pitching } = score;
  const earnedRuns = score.details?.pitching.earnedRuns;
  const era = earnedRunAverage({ earnedRuns, outs: pitching.outs });
  return <div className="team-stats">
    <div className="table-scroll">
      <table className="game-box-table">
        <caption>{copy.pitching(team.abbreviation)}</caption>
        <thead><tr><th scope="col">{copy.pitcher}</th>{pitchingColumns.map((key) =>
          <th key={key} scope="col" className={earnedRuns === undefined && (key === 'earnedRuns' || key === 'era') ? 'unavailable-stat' : undefined}>{copy.columns[key]}</th>,
        )}</tr></thead>
        <tbody><tr><th scope="row">{team.startingPitcher.name}</th>
          <td>{formatInnings(pitching.outs)}</td><td>{pitching.hits}</td><td>{pitching.runs}</td><td><StatValue value={earnedRuns} /></td>
          <td>{pitching.walks}</td><td>{pitching.strikeouts}</td><td><StatValue value={score.details?.pitching.homeRunsAllowed} /></td>
          <td><StatValue value={era?.toFixed(2)} /></td>
        </tr></tbody>
      </table>
    </div>
    <PitchingNotes score={score} abbreviation={team.abbreviation} />
  </div>;
}

type RateDetails = Pick<BatterBoxDetails, 'totalBases' | 'hitByPitch' | 'sacrificeFlies'>;

function battingDetailsTotals(details: Readonly<Record<string, BatterBoxDetails>> | undefined): RateDetails | undefined {
  const lines = Object.values(details ?? {});
  if (lines.length === 0) return undefined;
  return lines.reduce<Required<RateDetails>>((totals, line) => ({
    totalBases: totals.totalBases + line.totalBases,
    hitByPitch: totals.hitByPitch + (line.hitByPitch ?? 0),
    sacrificeFlies: totals.sacrificeFlies + (line.sacrificeFlies ?? 0),
  }), { totalBases: 0, hitByPitch: 0, sacrificeFlies: 0 });
}

function BattingCells({ line, details }: { line: Omit<BattingLine, 'playerId'>; details?: RateDetails }) {
  const average = battingAverage(line);
  const rateLine = { ...line, hitByPitch: details?.hitByPitch, sacrificeFlies: details?.sacrificeFlies };
  const onBase = onBasePercentage(rateLine);
  const ops = onBasePlusSlugging(rateLine, details?.totalBases ?? (line.hits === 0 ? 0 : null));
  const rate = (value: number | null) => value?.toFixed(3).replace(/^0\./, '.');
  return <>{battingColumns.map((key) => <td key={key}>{line[key]}</td>)}
    <td><StatValue value={rate(average)} /></td><td><StatValue value={rate(onBase)} /></td><td><StatValue value={rate(ops)} /></td>
  </>;
}
