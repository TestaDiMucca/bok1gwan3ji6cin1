import { useState } from 'react';
import { illustratedSpeedScale } from '#helpers/pitch-illustration';
import { pitchTypes, type PitchKind } from '#models/pitch-types';
import type { VisualLine } from '#models/visual-stats';
import { visualCopy as copy } from '#copy/en/visual-stats';

function pitchLabel(kind: PitchKind) {
  return kind.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
}

export function PitchProfile({ line, throws }: { line: VisualLine; throws?: 'left' | 'right' }) {
  const kinds = (Object.keys(line.pitches) as PitchKind[]).sort(
    (a, b) => line.pitches[b]!.count - line.pitches[a]!.count,
  );
  const [selected, setSelected] = useState<PitchKind>();
  if (!kinds.length) return <p role="status">{copy.noValues}</p>;
  const total = kinds.reduce((n, k) => n + line.pitches[k]!.count, 0);
  return (
    <div className="visual-stat-section">
      <div className="player-chart-layout">
        <figure className="stat-chart player-chart">
          <svg viewBox="0 0 320 310" role="img" aria-label={copy.movement}>
            <circle className="player-chart-surface" cx="160" cy="150" r="126" />
            {[42, 84, 126].map((r) => (
              <circle key={r} className="chart-reference" cx="160" cy="150" r={r} />
            ))}
            <path className="chart-axis" d="M34 150 H286 M160 24 V276" />
            <text x="160" y="16" textAnchor="middle">
              {copy.lessDrop}
            </text>
            <text x="160" y="299" textAnchor="middle">
              {copy.moreDrop}
            </text>
            <text x="8" y="145">
              {throws === 'left' ? copy.arm : copy.glove}
            </text>
            <text x="312" y="145" textAnchor="end">
              {throws === 'left' ? copy.glove : copy.arm}
            </text>
            {kinds.map((kind) => {
              const pitch = line.pitches[kind]!;
              const profile = pitchTypes[kind];
              const velocity = pitch.velocityCount
                ? pitch.velocitySum / pitch.velocityCount
                : profile.referenceMph;
              const scale = illustratedSpeedScale(kind, velocity);
              const x = 160 + profile.movement.armSide * 82 * scale * (throws === 'left' ? -1 : 1);
              const y = 115 + profile.movement.drop * 110 * scale;
              return (
                <ellipse
                  key={kind}
                  className={`pitch-region pitch-color-${kind}`}
                  cx={x}
                  cy={y}
                  rx={15 + 8 * Math.sqrt(pitch.count / total)}
                  ry={14 + 6 * Math.sqrt(pitch.count / total)}
                  opacity={selected && selected !== kind ? 0.12 : 1}
                />
              );
            })}
          </svg>
        </figure>
        <div className="player-chart-key" aria-label={copy.pitch}>
          {kinds.map((kind) => {
            const pitch = line.pitches[kind]!;
            return (
              <button
                type="button"
                key={kind}
                className="player-chart-key-item"
                aria-pressed={selected === kind}
                onClick={() => setSelected(selected === kind ? undefined : kind)}
              >
                <span className={`player-chart-swatch pitch-color-${kind}`} />
                <span>
                  <strong>{pitchLabel(kind)}</strong>
                  <small>
                    {total ? ((100 * pitch.count) / total).toFixed(1) : '0'}% ·{' '}
                    {pitch.velocityCount
                      ? (pitch.velocitySum / pitch.velocityCount).toFixed(1) + ' mph'
                      : '–'}
                  </small>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
