import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { exhibitionCopy, scoreCopy as copy } from '#copy/en/exhibition';
import type { ExhibitionSnapshot, ExhibitionTeam } from '#models/exhibition';
import type { BattingLine, BattingSide, TeamBoxScore } from '#models/game-result';
import { LineScore } from './line-score.tsx';

interface BoxScoreProps {
  exhibition: Extract<ExhibitionSnapshot, { status: 'playing' | 'final' }>;
}

const sides = ['away', 'home'] as const;
const battingColumns = ['atBats', 'runs', 'hits', 'runsBattedIn', 'walks', 'strikeouts'] as const;

export function BoxScore({ exhibition }: BoxScoreProps) {
  const { position } = exhibition;
  const live = exhibition.status === 'playing';
  const scores = live ? exhibition.boxScore : exhibition.result;
  const half = `${position.inning}-${position.batting}`;
  const [manual, setManual] = useState<{ half: string; side: BattingSide } | null>(null);
  const selected = manual?.half === half ? manual.side : position.batting;
  const id = useId();
  const tabs = useRef<Partial<Record<BattingSide, HTMLButtonElement | null>>>({});

  function selectTab(side: BattingSide) {
    setManual({ half, side });
  }

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>, side: BattingSide) {
    let next: BattingSide;
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowRight': next = side === 'away' ? 'home' : 'away'; break;
      case 'Home': next = 'away'; break;
      case 'End': next = 'home'; break;
      default: return;
    }
    event.preventDefault();
    selectTab(next);
    tabs.current[next]?.focus();
  }

  return (
    <section className="scorecard" aria-labelledby="box-score-title">
      <h2 id="box-score-title">{copy.boxScore}</h2>
      <LineScore teams={exhibition} score={live ? exhibition.lineScore : exhibition.result} position={live ? position : undefined} />
      <div className="box-score-tabs" role="tablist" aria-label={copy.teamBoxScores}>
        {sides.map((side) => (
          <button key={side} ref={(element) => { tabs.current[side] = element; }} type="button" role="tab"
            id={`${id}-${side}-tab`} aria-controls={`${id}-${side}-panel`} aria-selected={selected === side}
            tabIndex={selected === side ? 0 : -1} onClick={() => selectTab(side)} onKeyDown={(event) => onTabKey(event, side)}>
            {exhibition[side].name}
          </button>
        ))}
      </div>
      {sides.map((side) => (
        <div key={side} role="tabpanel" id={`${id}-${side}-panel`} aria-labelledby={`${id}-${side}-tab`}
          hidden={selected !== side} tabIndex={0}>
          <TeamStats team={exhibition[side]} score={scores[side]} activeBatter={live && position.batting === side ? position.batterId : undefined} />
        </div>
      ))}
    </section>
  );
}

function TeamStats({ team, score, activeBatter }: { team: ExhibitionTeam; score: TeamBoxScore; activeBatter?: string }) {
  const players = new Map(team.lineup.map((player) => [player.id, player]));
  const { pitching } = score;
  const totals = { atBats: 0, runs: 0, hits: 0, runsBattedIn: 0, walks: 0, strikeouts: 0 };
  for (const line of score.batting) {
    for (const key of battingColumns) totals[key] += line[key];
  }

  return (
    <div className="team-stats table-scroll">
      <table>
        <caption>{copy.batting(team.name)}</caption>
        <thead>
          <tr>
            <th scope="col">{copy.batter}</th>
            {battingColumns.map((key) => <th key={key} scope="col">{copy.columns[key]}</th>)}
            <th scope="col"><abbr title={copy.averageHelp}>{copy.average}</abbr></th>
          </tr>
        </thead>
        <tbody>
          {score.batting.map((line) => {
            const player = players.get(line.playerId);
            const atBat = line.playerId === activeBatter;
            return (
              <tr key={line.playerId} className={atBat ? 'box-score-at-bat' : undefined}>
                <th scope="row" aria-current={atBat ? 'true' : undefined}>
                  {player?.name} <span className="box-score-position">{player?.position}</span>
                </th>
                <BattingCells line={line} />
              </tr>
            );
          })}
        </tbody>
        <tfoot><tr><th scope="row">{copy.totals}</th><BattingCells line={totals} /></tr></tfoot>
      </table>
      <p className="team-contact"><abbr title={copy.groundBallRateHelp}>{copy.groundBallRate}</abbr>{' '}
        {score.fairContacts > 0 ? `${(score.groundBalls * 100 / score.fairContacts).toFixed(1)}%` : exhibitionCopy.missing}
      </p>
      <table>
        <caption>{copy.pitching(team.name)}</caption>
        <thead>
          <tr>
            <th scope="col">{copy.pitcher}</th><th scope="col">{copy.columns.inningsPitched}</th><th scope="col">{copy.columns.hits}</th>
            <th scope="col">{copy.columns.runs}</th><th scope="col">{copy.columns.walks}</th>
            <th scope="col">{copy.columns.strikeouts}</th><th scope="col">{copy.columns.pitches}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">{team.startingPitcher.name}</th>
            <td>{Math.floor(pitching.outs / 3)}.{pitching.outs % 3}</td>
            <td>{pitching.hits}</td><td>{pitching.runs}</td><td>{pitching.walks}</td>
            <td>{pitching.strikeouts}</td><td>{pitching.pitches}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function BattingCells({ line }: { line: Omit<BattingLine, 'playerId'> }) {
  const average = line.atBats > 0 ? (line.hits / line.atBats).toFixed(3).replace(/^0\./, '.') : exhibitionCopy.missing;
  return <>{battingColumns.map((key) => <td key={key}>{line[key]}</td>)}<td>{average}</td></>;
}
