import type { CSSProperties, ReactNode } from 'react';
import { baseballCopy } from '#copy/en/baseball/baseball';
import type { FieldPoint, RunnerMove } from '#models/game-result';
import { motionGeometry, type ContactTrail, type MotionTrack } from './field-motion.ts';
import { FieldPortrait, OffensivePortrait, type FieldPerson } from './field-portrait.tsx';
import { runnerPortraitOffset } from './portrait-layout.ts';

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
  const duration = `${motion?.duration ?? 0}ms`;
  const style: CSSProperties & Record<`--${string}`, string> = { '--motion-duration': duration };

  if (transient && !active) return null;

  return (
    <g
      className={`field-actor${active ? ' actor-playing' : ''}${transient ? ' actor-transient' : ''}`}
      style={style}
    >
      {!transient && (
        <g className={`actor-rest ${kind}-rest`} transform={`translate(${end.x} ${end.y})`}>
          {children}
        </g>
      )}
      {active && (
        <g
          className={`actor-motion ${kind}-motion`}
          transform={`translate(${track.start.x} ${track.start.y})`}
        >
          <g>
            <animateMotion
              ref={startMotion}
              begin="indefinite"
              path={active.path}
              fill="freeze"
              dur={duration}
              calcMode="linear"
              keyTimes={active.keyTimes}
              keyPoints={active.keyPoints}
            />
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

export function Ball({
  track,
  trail,
  animate,
  contact,
}: {
  track: MotionTrack;
  trail?: ContactTrail;
  animate: boolean;
  contact: boolean;
}) {
  return (
    <g aria-hidden="true">
      {trail && (
        <path
          className={animate ? 'ball-trail ball-trail-playing' : 'ball-trail'}
          d={trail.path}
          style={{ animationDelay: `${trail.start}ms`, animationDuration: `${trail.duration}ms` }}
        />
      )}
      {trail?.afterContact && (
        <path
          className={
            animate
              ? 'ball-trail ball-trail-after ball-trail-after-playing'
              : 'ball-trail ball-trail-after'
          }
          d={trail.afterContact.path}
          style={{
            animationDelay: `${trail.afterContact.start}ms`,
            animationDuration: `${trail.afterContact.duration}ms`,
          }}
        />
      )}
      {trail?.bounce && (
        <circle
          className={animate ? 'ball-bounce ball-bounce-playing' : 'ball-bounce'}
          cx={trail.bounce.point.x}
          cy={trail.bounce.point.y}
          r="5"
          style={{ animationDelay: `${trail.bounce.at}ms` }}
        />
      )}
      <FieldActor kind="ball" track={track} animate={animate}>
        <circle className="ball" r={contact ? 5 : 3.5} />
      </FieldActor>
    </g>
  );
}

export function Fielder({
  code,
  name,
  track,
  animate,
  handledBall,
  backingUp,
  shading,
  person,
  portrait,
  portraitOffset,
}: {
  code: string;
  name?: string;
  track: MotionTrack;
  animate: boolean;
  handledBall: boolean;
  backingUp: boolean;
  shading: boolean;
  person?: FieldPerson;
  portrait?: boolean;
  portraitOffset?: boolean;
}) {
  const action = handledBall
    ? ' fielder-handled-ball'
    : track.steps.length && !shading
      ? ' fielder-covering'
      : '';
  return (
    <FieldActor kind="fielder" track={track} animate={animate}>
      <g
        className={`fielder${action}${backingUp ? ' fielder-backing-up' : ''}`}
        data-position={code}
      >
        <title>
          {code} · {name}
          {backingUp ? ` · ${baseballCopy.backingUp}` : ''}
        </title>
        {portrait && person ? (
          <g transform={portraitOffset ? 'translate(0 -36)' : undefined}>
            <FieldPortrait person={person} />
            <text className="portrait-position" y="17">
              {code}
            </text>
          </g>
        ) : (
          <>
            <circle r="13" />
            <text y="4.5">{code}</text>
          </>
        )}
        {name && (
          <text className="fielder-tooltip" x="0" y="-19">
            {name}
          </text>
        )}
      </g>
    </FieldActor>
  );
}

export function Runner({
  name,
  point,
  track,
  move,
  stays,
  animate,
  person,
  portrait,
}: {
  name: string;
  point: FieldPoint;
  track?: MotionTrack;
  move?: RunnerMove;
  stays: boolean;
  animate: boolean;
  person?: FieldPerson;
  portrait?: boolean;
}) {
  return (
    <FieldActor
      kind="runner"
      track={track ?? { start: point, steps: [] }}
      animate={animate}
      transient={!stays}
    >
      <g
        className="runner"
        data-portrait={Boolean(portrait && person)}
        data-runner={move?.playerId}
        data-result={move?.result}
      >
        <title>{name}</title>
        {portrait && person ? (
          <g transform={`translate(${runnerPortraitOffset.x} ${runnerPortraitOffset.y})`}>
            <OffensivePortrait person={person} />
          </g>
        ) : (
          <circle r="8" />
        )}
        <text
          className="runner-tooltip"
          x={portrait && person ? runnerPortraitOffset.x : 0}
          y={portrait && person ? runnerPortraitOffset.y - 27 : -13}
        >
          {move?.result === 'out' ? baseballCopy.retiredRunner(name) : name}
        </text>
      </g>
    </FieldActor>
  );
}

export function Batter({
  person,
  point,
  portrait,
  name,
}: {
  person?: FieldPerson;
  point: FieldPoint;
  portrait: boolean;
  name: string;
}) {
  return (
    <g className="fielder field-batter" transform={`translate(${point.x} ${point.y})`}>
      <title>{name}</title>
      {portrait && person ? (
        <OffensivePortrait person={person} />
      ) : (
        <>
          <circle r="10" />
          <text y="4.5">B</text>
        </>
      )}
      <text className="fielder-tooltip" x="0" y={portrait && person ? -27 : -19}>
        {name}
      </text>
    </g>
  );
}
