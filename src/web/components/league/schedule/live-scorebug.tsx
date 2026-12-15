import { formatRate as rate } from '#helpers/statistics/stat-rates';
import { baseballCopy } from '#copy/en/baseball/baseball';
import { leagueCopy as copy } from '#copy/en/league';
import type { LeagueLiveScorebug } from '#models/league/league';

const names = ['first', 'second', 'third'] as const;
const centers = ['33 18', '21 7', '9 18'] as const;

export function LiveScorebug({
  bases,
  pitcher,
  pitcherEra,
  batter,
  batterAverage,
}: LeagueLiveScorebug) {
  const occupied = names.filter((_, index) => bases[index]);
  const label = occupied.length
    ? baseballCopy.runnersOn(occupied.map((base) => baseballCopy.bases[base].name).join(', '))
    : baseballCopy.basesEmpty;
  return (
    <div className="slate-live-scorebug" role="group" aria-label={copy.liveMatchup}>
      <div className="slate-live-situation">
        <svg className="slate-live-bases" viewBox="0 0 42 26" role="img" aria-label={label}>
          {names.map((base, index) => (
            <path
              key={base}
              data-occupied={bases[index]}
              d="M0 -5.5 5.5 0 0 5.5 -5.5 0Z"
              transform={`translate(${centers[index]})`}
            />
          ))}
        </svg>
      </div>
      <dl className="slate-live-players">
        <div>
          <dt>
            <abbr title={copy.pitcher}>{copy.pitcherShort}</abbr>
          </dt>
          <dd>
            {pitcher ?? '–'}{' '}
            <span title={copy.era}>({pitcherEra == null ? '–' : pitcherEra.toFixed(2)})</span>
          </dd>
        </div>
        <div>
          <dt>
            <abbr title={copy.batter}>{copy.batterShort}</abbr>
          </dt>
          <dd>
            {batter ?? '–'} <span title={copy.average}>({rate(batterAverage ?? null)})</span>
          </dd>
        </div>
      </dl>
    </div>
  );
}

export function ScheduleOuts({ outs }: { outs: number }) {
  return (
    <span className="slate-live-outs" role="img" aria-label={baseballCopy.outs(outs)}>
      {[1, 2].map((out) => (
        <span key={out} data-filled={outs >= out} />
      ))}
    </span>
  );
}
