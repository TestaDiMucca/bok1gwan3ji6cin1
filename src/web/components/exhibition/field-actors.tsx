import type { CSSProperties, ReactNode } from 'react';
import { baseballCopy } from '#copy/en/baseball';
import type { FieldPoint, RunnerMove } from '#models/game-result';
import { motionGeometry, type MotionTrack } from './field-motion.ts';

interface ActorProps {
  kind: 'ball' | 'fielder' | 'runner';
  track: MotionTrack;
  animate: boolean;
  transient?: boolean;
  children: ReactNode;
}

function FieldActor({ kind, track, animate, transient = false, children }: ActorProps) {
  const { end, motion } = motionGeometry(track);
  const active = animate ? motion : null;
  const style: CSSProperties & Record<`--${string}`, string> = { '--motion-duration': `${motion?.duration ?? 0}ms` };

  if (transient && !active) return null;

  return (
    <g className={`field-actor${active ? ' actor-playing' : ''}${transient ? ' actor-transient' : ''}`} style={style}>
      {!transient && <g className={`actor-rest ${kind}-rest`} transform={`translate(${end.x} ${end.y})`}>{children}</g>}
      {active && (
        <g className={`actor-motion ${kind}-motion`} transform={`translate(${track.start.x} ${track.start.y})`}>
          <g>
            <animateMotion ref={startMotion} begin="indefinite" path={active.path} fill="freeze" dur={`${active.duration}ms`}
              calcMode="linear" keyTimes={active.keyTimes} keyPoints={active.keyPoints} />
            {children}
          </g>
        </g>
      )}
    </g>
  );
}

function startMotion(animation: SVGAnimationElement | null) {
  animation?.beginElement();
}

export function Ball({ track, trail, animate, contact }: {
  track: MotionTrack; trail?: string; animate: boolean; contact: boolean;
}) {
  return (
    <g aria-hidden="true">
      {trail && <path className="ball-trail" d={trail} />}
      <FieldActor kind="ball" track={track} animate={animate}>
        <circle className="ball" r={contact ? 5 : 3.5} />
      </FieldActor>
    </g>
  );
}

export function Fielder({ code, name, track, animate, handledBall }: { code: string; name?: string; track: MotionTrack; animate: boolean; handledBall: boolean }) {
  const action = handledBall ? ' fielder-handled-ball' : track.steps.length ? ' fielder-covering' : '';
  return (
    <FieldActor kind="fielder" track={track} animate={animate}>
      <g className={`fielder${action}`} data-position={code}>
        <title>{code} · {name}</title>
        <circle r="13" />
        <text y="4.5">{code}</text>
      </g>
    </FieldActor>
  );
}

export function Runner({ name, point, track, move, stays, animate }: {
  name: string;
  point: FieldPoint;
  track?: MotionTrack;
  move?: RunnerMove;
  stays: boolean;
  animate: boolean;
}) {
  return (
    <FieldActor kind="runner" track={track ?? { start: point, steps: [] }} animate={animate} transient={!stays}>
      <g className="runner" data-runner={move?.playerId} data-result={move?.result}>
        <title>{name}</title>
        <circle r="8" />
        <text className="runner-tooltip" x="0" y="-13">{move?.result === 'out' ? baseballCopy.retiredRunner(name) : name}</text>
      </g>
    </FieldActor>
  );
}
