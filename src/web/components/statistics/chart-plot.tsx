import { useState, type ReactNode } from 'react';
import { visualCopy as copy } from '#copy/en/visual-stats';

export interface ChartObservation {
  readonly label: string;
  readonly displayLabel?: ReactNode;
  readonly values: readonly { readonly name: string; readonly value: number | null }[];
}

/** Share pointer and keyboard inspection across charts with the same plot coordinates. */
export function ChartPlot({
  label,
  observations,
  children,
}: {
  label: string;
  observations: readonly ChartObservation[];
  children: ReactNode;
}) {
  const [active, setActive] = useState<number | null>(null);
  const index = active === null ? null : Math.min(active, observations.length - 1);
  const selected = index === null ? undefined : observations[index];
  const position =
    index === null
      ? 0
      : observations.length < 2
        ? 258
        : 48 + (index / (observations.length - 1)) * 420;
  return (
    <div className="chart-plot">
      <svg viewBox="0 0 488 188" role="group" aria-label={label}>
        <g role="img" aria-label={label}>
          {children}
        </g>
        {selected && (
          <path className="chart-reference" d={`M${position} 20 V154`} pointerEvents="none" />
        )}
        <rect
          x="48"
          y="20"
          width="420"
          height="160"
          fill="transparent"
          tabIndex={0}
          role="slider"
          aria-label={label}
          aria-valuemin={1}
          aria-valuemax={Math.max(1, observations.length)}
          aria-valuenow={(index ?? 0) + 1}
          aria-valuetext={
            selected
              ? `${selected.label}: ${selected.values.map((v) => `${v.name} ${v.value ?? '–'}`).join(', ')}`
              : observations[0]?.label
          }
          onFocus={() => setActive(0)}
          onBlur={() => setActive(null)}
          onPointerLeave={() => setActive(null)}
          onPointerMove={(event) => {
            const svg = event.currentTarget.ownerSVGElement;
            const matrix = svg?.getScreenCTM();
            if (!svg || !matrix) return;
            const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(
              matrix.inverse(),
            );
            setActive(
              Math.max(
                0,
                Math.min(
                  observations.length - 1,
                  Math.round(((point.x - 48) / 420) * (observations.length - 1)),
                ),
              ),
            );
          }}
          onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape'].includes(event.key)) return;
            event.preventDefault();
            if (event.key === 'Escape') setActive(null);
            else if (event.key === 'Home') setActive(0);
            else if (event.key === 'End') setActive(observations.length - 1);
            else
              setActive(
                Math.max(
                  0,
                  Math.min(
                    observations.length - 1,
                    (index ?? 0) + (event.key === 'ArrowRight' ? 1 : -1),
                  ),
                ),
              );
          }}
        />
      </svg>
      {selected && (
        <div
          className="chart-hover"
          data-edge={position < 130 ? 'start' : position > 360 ? 'end' : undefined}
          role="tooltip"
          style={{ left: `${(position / 488) * 100}%` }}
        >
          <strong>{selected.displayLabel ?? selected.label}</strong>
          {selected.values.map(({ name, value }) => (
            <span key={name}>
              {name} · {value ?? '–'}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function EmptyChartPlot() {
  return (
    <div className="chart-plot chart-empty" role="status">
      {copy.noValues}
    </div>
  );
}
