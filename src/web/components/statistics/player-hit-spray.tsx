import { useState } from 'react';
import { visualCopy as copy } from '#copy/en/visual-stats';
import {
  sprayDepthLimit,
  type HitType,
  type VisualLine,
  type VisualScope,
} from '#models/visual-stats';
import { sprayPoints } from './spray-points.ts';

const hitTypes: readonly HitType[] = ['single', 'double', 'triple', 'homeRun'];

function point(angle: number, depth: number) {
  return {
    x: 160 + Math.sin((angle * Math.PI) / 180) * depth * 0.48,
    y: 252 - Math.cos((angle * Math.PI) / 180) * depth * 0.48,
  };
}

export function HitSpray({
  line,
  totalHits,
}: {
  line: VisualLine;
  totalHits: VisualScope['totalHits'];
}) {
  const [selected, setSelected] = useState<HitType>();
  const mapped = hitTypes.reduce(
    (n, k) => n + Object.values(line.hits[k]?.bins ?? {}).reduce((a, b) => a + b, 0),
    0,
  );
  const left = point(-45, sprayDepthLimit);
  const right = point(45, sprayDepthLimit);
  return (
    <div className="visual-stat-section">
      <div className="player-chart-layout">
        <figure className="stat-chart player-chart">
          <svg viewBox="0 0 320 275" role="img" aria-label={copy.spray}>
            <path
              className="player-chart-surface"
              d={`M160 252 L${left.x} ${left.y} A216 216 0 0 1 ${right.x} ${right.y} Z`}
            />
            {[100, 200, 300, 400].map((depth) => {
              const l = point(-45, depth),
                r = point(45, depth);
              return (
                <g key={depth}>
                  <path
                    className="chart-reference"
                    d={`M${l.x} ${l.y} A${depth * 0.48} ${depth * 0.48} 0 0 1 ${r.x} ${r.y}`}
                  />
                  <text x={l.x + 3} y={l.y - 3}>
                    {depth}
                  </text>
                </g>
              );
            })}
            <path className="player-chart-infield" d="M160 252 L119 211 Q160 175 201 211 Z" />
            <path className="chart-axis" d="M160 248 L139 227 L160 206 L181 227 Z" />
            <path className="player-chart-plate" d="M155 249 H165 V253 L160 257 L155 253 Z" />
            {hitTypes.flatMap((kind) =>
              Object.entries(line.hits[kind]?.bins ?? {}).flatMap(([bin, count]) =>
                sprayPoints(`${bin}`, count).map(({ angle, distance }, index) => {
                  const p = point(angle, distance);
                  return (
                    <circle
                      key={`${kind}-${bin}-${index}`}
                      className={`hit-mark hit-color-${kind}`}
                      cx={p.x}
                      cy={p.y}
                      r={3.5}
                      opacity={selected && selected !== kind ? 0.12 : 1}
                    >
                      <title>
                        {copy[kind]} · {count}
                      </title>
                    </circle>
                  );
                }),
              ),
            )}
          </svg>
        </figure>
        <div className="player-chart-key" aria-label={copy.hitType}>
          {hitTypes.map((kind) => (
            <button
              type="button"
              key={kind}
              className="player-chart-key-item"
              aria-pressed={selected === kind}
              onClick={() => setSelected(selected === kind ? undefined : kind)}
            >
              <span className={`player-chart-swatch hit-color-${kind}`} />
              <span>
                <strong>{copy[kind]}</strong>
                <small>{totalHits[kind] ?? line.hits[kind]?.count ?? 0}</small>
              </span>
            </button>
          ))}
        </div>
      </div>
      {!mapped && <p role="status">{copy.noLocations}</p>}
    </div>
  );
}
