import type { ExhibitionFixture } from '#models/exhibition';
import type { GamePosition } from '#models/game-result';
import { teamLabelColors } from './team-label-colors.ts';
import '#styles/game/scorebug.css';

interface ScorebugProps {
  teams: Pick<ExhibitionFixture, 'away' | 'home'>;
  position: GamePosition;
}

const baseNames = ['first', 'second', 'third'] as const;
const baseCenters = ['33 18', '21 7', '9 18'] as const;

export function Scorebug({ teams, position }: ScorebugProps) {
  const { batting, inning, bases, count, outs, runs } = position;
  const occupied = baseNames.filter((_, index) => bases[index] !== null);
  const occupiedLabel = occupied.map((base) => baseballCopy.bases[base].name).join(', ');

  return (
    <section className="scorebug" aria-label={exhibitionCopy.liveScore}>
      <div className="scorebug-teams">
        {(['away', 'home'] as const).map((side) => (
          <div
            className="scorebug-team"
            key={side}
            aria-current={batting === side ? 'true' : undefined}
          >
            <abbr
              style={teamLabelColors(teams[side])}
              title={teams[side].name}
              aria-label={teams[side].name}
            >
              {teams[side].abbreviation}
            </abbr>
            <strong>{runs[side]}</strong>
          </div>
        ))}
      </div>
      <div className="scorebug-state">
        <span
          className="scorebug-inning"
          role="img"
          aria-label={baseballCopy.halfInning(batting, inning)}
        >
          <span aria-hidden="true">{batting === 'away' ? '▴' : '▾'}</span>
          {inning}
        </span>
        <svg
          className="scorebug-bases"
          viewBox="0 0 42 26"
          role="img"
          aria-label={
            occupied.length ? baseballCopy.runnersOn(occupiedLabel) : baseballCopy.basesEmpty
          }
        >
          {baseNames.map((name, index) => (
            <path
              key={name}
              className="scorebug-base"
              data-base={name}
              data-occupied={bases[index] !== null}
              d="M0 -5.5 5.5 0 0 5.5 -5.5 0Z"
              transform={`translate(${baseCenters[index]})`}
            />
          ))}
        </svg>
        <span className="scorebug-count" role="img" aria-label={baseballCopy.count(count)}>
          {count.balls}–{count.strikes}
        </span>
        <span className="scorebug-outs" role="img" aria-label={baseballCopy.outs(outs)}>
          {[1, 2].map((out) => (
            <span key={out} data-filled={outs >= out} />
          ))}
        </span>
      </div>
    </section>
  );
}
import { baseballCopy } from '#copy/en/baseball/baseball';
import { exhibitionCopy } from '#copy/en/exhibition';
