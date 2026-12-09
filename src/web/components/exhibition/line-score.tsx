import type { ReactNode } from 'react';
import { exhibitionCopy, scoreCopy as copy } from '#copy/en/exhibition';
import type { ExhibitionTeam } from '#models/exhibition';
import type { BattingSide, GameLineScore, GamePosition, TeamLineScore } from '#models/game-result';

type ScoreTeam = Pick<ExhibitionTeam, 'abbreviation' | 'name'>;
type ScorePosition = Pick<GamePosition, 'inning' | 'batting'>;

interface LineScoreProps {
  teams: Readonly<Record<BattingSide, ScoreTeam>>;
  score: GameLineScore;
  position?: ScorePosition;
  renderTeam?: (side: BattingSide) => ReactNode;
  captionHidden?: boolean;
}

export function LineScore({ teams, score, position, renderTeam, captionHidden }: LineScoreProps) {
  const inningCount = Math.max(score.away.innings.length, position?.inning ?? 0);
  const inningNumbers = Array.from({ length: inningCount }, (_, index) => index + 1);
  const skippedLastHalf =
    !position && score.home.runs > score.away.runs && score.home.innings.at(-1) === null;

  return (
    <div className="table-scroll">
      <table className="line-score">
        <caption className={captionHidden ? 'visually-hidden' : undefined}>
          {copy.lineScore}
        </caption>
        <thead>
          <tr>
            <th scope="col">{copy.team}</th>
            {inningNumbers.map((inning) => (
              <th scope="col" key={inning}>
                {inning}
              </th>
            ))}
            <th className="total-start" scope="col">
              <abbr title={copy.runs}>{copy.columns.runs}</abbr>
            </th>
            <th scope="col">
              <abbr title={copy.hits}>{copy.columns.hits}</abbr>
            </th>
            <th scope="col">
              <abbr title={copy.errors}>{copy.columns.errors}</abbr>
            </th>
          </tr>
        </thead>
        <tbody>
          {(['away', 'home'] as const).map((side) => (
            <LineScoreRow
              key={side}
              team={teams[side]}
              score={score[side]}
              side={side}
              position={position}
              name={renderTeam?.(side)}
              inningNumbers={inningNumbers}
              skippedLastHalf={side === 'home' && skippedLastHalf}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LineScoreRow({
  team,
  score,
  side,
  position,
  inningNumbers,
  skippedLastHalf,
  name,
}: {
  team: ScoreTeam;
  name?: ReactNode;
  score: TeamLineScore;
  side: BattingSide;
  position?: ScorePosition;
  inningNumbers: readonly number[];
  skippedLastHalf: boolean;
}) {
  return (
    <tr>
      <th scope="row">
        {name ?? (
          <abbr title={team.name} aria-label={team.name}>
            {team.abbreviation}
          </abbr>
        )}
      </th>
      {inningNumbers.map((inning) => {
        const active = position?.inning === inning && position.batting === side;
        const skipped = skippedLastHalf && inning === inningNumbers.length;
        return (
          <td key={inning} data-current={active}>
            {skipped ? (
              <abbr title={copy.halfSkipped}>{copy.skipped}</abbr>
            ) : (
              (score.innings[inning - 1] ?? (active ? 0 : exhibitionCopy.missing))
            )}
          </td>
        );
      })}
      <td className="total total-start">{score.runs}</td>
      <td className="total">{score.hits}</td>
      <td className="total">{score.errors}</td>
    </tr>
  );
}
