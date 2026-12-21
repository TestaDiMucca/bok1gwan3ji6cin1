import { useEffect, useRef } from 'react';
import {
  baseballCopy,
  pitchLabels,
  pitchOutcomeLabels,
  plateAppearanceResultLabel,
} from '#copy/en/baseball/baseball';
import { exhibitionCopy as copy } from '#copy/en/exhibition';
import type { AtBatView, ThrowingHand } from '#models/exhibition';
import type { PlayOutcome } from '#models/game-result';
import '#styles/game/strike-zone.css';
import { pitchTrace, taperedPitchPath } from './pitch-trace.ts';

interface StrikeZoneProps {
  atBat: AtBatView;
  batterName?: string;
  throws: ThrowingHand;
  result?: PlayOutcome;
}

export function StrikeZone({ atBat, batterName, throws, result }: StrikeZoneProps) {
  const { pitches } = atBat;
  const latest = pitches.at(-1);
  const resultLabel = result && plateAppearanceResultLabel(result);
  const history = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = history.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [pitches.length, atBat.batterId]);

  return (
    <section className="strike-zone" aria-labelledby="strike-zone-title">
      <h2 id="strike-zone-title">{copy.strikeZone}</h2>
      <p className="zone-caption" title={batterName}>
        {batterName ?? copy.missing}
      </p>
      <svg className="zone-chart" viewBox="0 0 240 230" role="img" aria-label={copy.pitchPaths}>
        <rect className="zone-grid" x="86" y="80" width="68" height="92" rx="2" />
        <path className="zone-grid-lines" d="M108.67 80v92m22.66-92v92M86 110.67h68m-68 30.66h68" />
        <path className="zone-plate" d="M106 219h28v5l-14 5-14-5z" />
        {pitches.map((pitch, index) => {
          const trace = pitchTrace(pitch, throws);
          const { x, y } = trace.end;
          const number = index + 1;
          const newest = number === pitches.length;
          return (
            <g
              key={`${atBat.batterId}/${number}`}
              className={`zone-pitch zone-${pitch.outcome}${newest ? ' zone-latest' : ''}`}
            >
              <title>
                {number} · {baseballCopy.pitchDescription(pitch)}
              </title>
              <path d={taperedPitchPath(trace, newest)} />
              <g className="zone-pitch-marker">
                <circle cx={x} cy={y} r={newest ? 9 : 7} />
                <text x={x} y={y}>
                  {number}
                </text>
              </g>
            </g>
          );
        })}
      </svg>
      <div className="zone-history" ref={history}>
        {latest ? (
          <ol className="zone-pitch-list" aria-label={copy.pitchesThisAtBat}>
            {pitches.map((pitch, index) => (
              <li key={index} className={`zone-${pitch.outcome}`}>
                <span className="zone-chip">{index + 1}</span>
                <span>
                  {pitchLabels[pitch.kind]} · {baseballCopy.pitchSpeed(pitch.velocity)}
                  <br />
                  <strong>
                    {pitch.intentional
                      ? baseballCopy.intentionalBall
                      : pitchOutcomeLabels[pitch.outcome]}
                    {index === pitches.length - 1 && resultLabel && <> ({resultLabel})</>}
                  </strong>
                  {pitch.buntShown && (
                    <small className="zone-caption">{baseballCopy.buntShown}</small>
                  )}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="zone-caption">{copy.waitingForPitch}</p>
        )}
      </div>
    </section>
  );
}
