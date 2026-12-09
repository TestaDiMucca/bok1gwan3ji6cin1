import { InlineToast, type ToastNotice } from '#components/ui/inline-toast';
import { baseballCopy } from '#copy/en/baseball/baseball';
import { exhibitionCopy as copy } from '#copy/en/exhibition';
import type { FieldAnimation } from '#hooks/use-exhibition';
import { gamePlayers } from '#helpers/game-players';
import type { ExhibitionSnapshot, ExhibitionTeam, FieldingPosition } from '#models/exhibition';
import type { ActiveFielders, FieldPoint, GamePitchEvent, GamePosition } from '#models/game-result';
import '#styles/game/ballpark.css';
import { Ball, Fielder, Runner } from './field-actors.tsx';
import { fieldBases, fielders, homePlate, mound } from './field-projection.ts';
import { playTimeline, type RunnerTrack } from './play-timeline.ts';

type FieldExhibition = Extract<ExhibitionSnapshot, { status: 'playing' | 'final' }>;
const bases = [
  { label: baseballCopy.bases.first.short, ...fieldBases[1] },
  { label: baseballCopy.bases.second.short, ...fieldBases[2] },
  { label: baseballCopy.bases.third.short, ...fieldBases[3] },
] as const;
const fielderCodes = Object.keys(fielders) as FieldingPosition[];

interface OccupiedBase extends FieldPoint {
  label: string;
  runnerId: string | null;
  runner?: string;
}

interface BallparkProps {
  exhibition: FieldExhibition;
  animation: FieldAnimation | null;
  fieldPlay: ToastNotice | null;
}

export function Ballpark({ exhibition, animation, fieldPlay }: BallparkProps) {
  const { position } = exhibition;
  const { defending, latest, assignments, animate, halfComplete } = fieldView(
    exhibition,
    animation,
  );
  const allBatters = new Map(
    [...gamePlayers(exhibition.away), ...gamePlayers(exhibition.home)].map(({ id, name }) => [
      id,
      name,
    ]),
  );
  const names = fieldNames(defending, allBatters, assignments);
  const occupiedBases: OccupiedBase[] = bases.map((base, index) => ({
    ...base,
    runnerId: position.bases[index],
    runner: runnerName(position.bases[index], allBatters),
  }));

  return (
    <section className="ballpark" aria-labelledby="ballpark-title">
      <header className="ballpark-header">
        <h2 id="ballpark-title">{copy.onField}</h2>
        <p title={defending.name}>{copy.fieldingTeam(defending.name)}</p>
      </header>
      <div className="field-view">
        <svg
          className="diamond"
          data-inactive={halfComplete || exhibition.status === 'final'}
          viewBox="0 55 640 455"
          role="img"
          aria-label={copy.diamond}
        >
          <path className="field-wall" d="M96 245Q343 64 592 245V229Q343 48 96 229Z" />
          <path className="field-warning-track" d="M320 454 96 245Q343 64 592 245Z" />
          <path className="field-grass" d="M320 449 107 251Q343 83 580 251Z" />
          <path className="field-stripe" d="M320 434 165 216Q194 199 228 187Z" />
          <path className="field-stripe" d="M320 434 438 182Q480 196 515 213Z" />
          <path className="field-dirt" d="M320 460 217 374Q253 315 337 283Q416 313 442 374Z" />
          <path className="field-grass" d="M321 419 267 371 335 322 390 370Z" />
          <path className="foul-lines" d={`M96 245 ${homePlate.x} ${homePlate.y} 592 245`} />
          <ellipse className="field-dirt" cx={mound.x} cy={mound.y} rx="19" ry="11" />
          <path className="home-plate" d="M314 430H326V435L320 440 314 435Z" />
          {occupiedBases.map(({ label, x, y, runnerId, runner }) => (
            <rect
              key={label}
              className={runnerId !== null ? 'base base-occupied' : 'base'}
              x={x - 7}
              y={y - 7}
              width="14"
              height="14"
              transform={`rotate(45 ${x} ${y})`}
            >
              <title>{baseballCopy.baseTitle(label, runner)}</title>
            </rect>
          ))}
          <FieldPlayers
            latest={latest}
            animate={animate}
            animateRunners={animation?.animateRunners ?? false}
            halfComplete={halfComplete}
            half={`${position.inning}-${position.batting}`}
            bases={occupiedBases}
            batterNames={allBatters}
            fielderNames={names}
          />
        </svg>
        <InlineToast label={copy.fieldResult} notice={fieldPlay} />
      </div>
      <dl className="visually-hidden">
        {occupiedBases.map(({ label, runner }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd title={runner}>{runner ?? copy.empty}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function fieldView(
  { position, latest, away, home }: FieldExhibition,
  animation: FieldAnimation | null,
) {
  const halfComplete = endedFieldingHalf(latest, position);
  const animate = latest !== null && latest.sequence === animation?.sequence;
  const displayPlay = animate || !position.fielders;
  const defending =
    ((displayPlay ? latest?.batting : undefined) ?? position.batting) === 'away' ? home : away;
  const assignments = (displayPlay ? latest?.fielders : undefined) ?? position.fielders;
  return {
    defending,
    latest: displayPlay || !halfComplete ? latest : null,
    assignments,
    animate,
    halfComplete,
  };
}

function endedFieldingHalf(latest: GamePitchEvent | null, position: GamePosition) {
  return (
    latest !== null &&
    (latest.batting !== position.batting || latest.inning !== position.inning || position.outs >= 3)
  );
}

function fieldNames(
  team: ExhibitionTeam,
  players: ReadonlyMap<string, string>,
  assignments?: ActiveFielders,
) {
  if (assignments)
    return new Map(Object.entries(assignments).map(([code, id]) => [code, players.get(id) ?? id]));
  return new Map<string, string>([
    ...team.lineup.map(({ name, position }) => [position, name] as const),
    ['P', team.startingPitcher.name],
  ]);
}

function runnerName(id: string | null, names: ReadonlyMap<string, string>) {
  return id === null ? undefined : (names.get(id) ?? id);
}

function FieldPlayers({
  latest,
  animate,
  animateRunners,
  halfComplete,
  half,
  bases,
  batterNames,
  fielderNames,
}: {
  latest: GamePitchEvent | null;
  animate: boolean;
  animateRunners: boolean;
  halfComplete: boolean;
  half: string;
  bases: readonly OccupiedBase[];
  batterNames: ReadonlyMap<string, string>;
  fielderNames: ReadonlyMap<string, string>;
}) {
  const sequence = latest?.sequence;
  const timeline = latest ? playTimeline(latest) : undefined;
  const ballHandlers = new Set(
    (latest?.play?.defense ?? latest?.runnerPlay?.defense)?.map(({ fielder }) => fielder),
  );
  const motion = animate && animateRunners ? timeline?.runners : undefined;

  return (
    <>
      {fielderCodes.map((code) => {
        const track = timeline?.fielders.get(code);
        return (
          <Fielder
            key={`${code}-${track ? sequence : 'ready'}`}
            code={code}
            name={fielderNames.get(code)}
            track={track ?? { start: fielders[code], steps: [] }}
            animate={animate}
            handledBall={ballHandlers.has(code)}
            backingUp={timeline?.backups?.has(code) ?? false}
            shading={timeline?.shades?.has(code) ?? false}
          />
        );
      })}
      <FieldRunners
        half={half}
        halfComplete={halfComplete}
        sequence={sequence}
        bases={bases}
        motion={motion}
        names={batterNames}
      />
      {latest && timeline && (
        <Ball
          key={latest.sequence}
          track={timeline.ball}
          trail={timeline.contactTrail}
          contact={latest.contact !== undefined}
          animate={animate}
        />
      )}
    </>
  );
}

function FieldRunners({
  half,
  halfComplete,
  sequence,
  bases,
  motion = [],
  names,
}: {
  half: string;
  halfComplete: boolean;
  sequence?: number;
  bases: readonly OccupiedBase[];
  motion?: readonly RunnerTrack[];
  names: ReadonlyMap<string, string>;
}) {
  const running = motion.filter(
    ({ move }) =>
      move.result !== 'safe' || (!halfComplete && bases[move.to - 1]?.runnerId === move.playerId),
  );
  const runnerLayer = JSON.stringify([
    half,
    bases.map(({ runnerId }) => runnerId),
    running.length ? sequence : null,
  ]);
  const runnersInMotion = new Set(running.map(({ move }) => move.playerId));
  const settled = bases.filter(
    ({ runnerId }) => runnerId !== null && !runnersInMotion.has(runnerId),
  );

  return (
    <g key={runnerLayer} className="field-runners">
      {settled.map(({ label, runner, x, y }) => (
        <Runner key={label} name={runner ?? ''} point={{ x, y }} stays animate={false} />
      ))}
      {running.map(({ move, track }) => (
        <Runner
          key={move.playerId}
          name={names.get(move.playerId) ?? move.playerId}
          point={track.start}
          track={track}
          move={move}
          stays={move.result === 'safe'}
          animate
        />
      ))}
    </g>
  );
}
