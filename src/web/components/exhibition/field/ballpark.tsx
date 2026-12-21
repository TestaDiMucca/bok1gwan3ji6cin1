import type { CSSProperties } from 'react';
import { InlineToast, type ToastNotice } from '#components/ui/inline-toast';
import { baseballCopy } from '#copy/en/baseball/baseball';
import { exhibitionCopy as copy } from '#copy/en/exhibition';
import type { FieldAnimation, PitchIntervalSignal } from '#hooks/use-exhibition';
import { gamePlayers } from '#helpers/game-players';
import { playerDisplayName } from '#helpers/player-display-name';
import type { ExhibitionSnapshot, ExhibitionTeam, FieldingPosition } from '#models/exhibition';
import type { ActiveFielders, FieldPoint, GameEvent, GamePosition } from '#models/game-result';
import '#styles/game/ballpark.css';
import { Ball, Batter, Fielder, Runner } from './field-actors.tsx';
import type { FieldPerson } from './field-portrait.tsx';
import { useTheme } from '#hooks/use-theme';
import { battingHand } from '#helpers/batting-hand';
import { homePlate } from './field-projection.ts';
import { fieldBases, fielders, mound, projectedFielders } from './field-projection.ts';
import type { FrozenParkContext } from '#models/park';
import { playTimeline, type RunnerTrack } from './play-timeline.ts';
import { ParkSurface } from './park/surface.tsx';
import { portraitOverlaps, runnerPortraitPoint } from './portrait-layout.ts';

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
  pitchInterval?: PitchIntervalSignal | null;
  fieldReady: boolean;
  fieldInactiveDelayMs: number;
  fieldNotices: readonly ToastNotice[];
  onFieldNoticeExpire?: (notice: ToastNotice) => void;
}

export function Ballpark({
  exhibition,
  animation,
  pitchInterval,
  fieldReady,
  fieldInactiveDelayMs,
  fieldNotices,
  onFieldNoticeExpire,
}: BallparkProps) {
  const { fieldPlayerDisplay } = useTheme();
  const { position } = exhibition;
  const { defending, latest, assignments, animate, halfComplete } = fieldView(
    exhibition,
    animation,
    fieldReady,
  );
  const allBatters = new Map(
    [...gamePlayers(exhibition.away), ...gamePlayers(exhibition.home)].map((player) => [
      player.id,
      playerDisplayName(player),
    ]),
  );
  const names = fieldNames(defending, allBatters, assignments);
  const { people, batter } = fieldParticipants(
    exhibition,
    latest,
    defending,
    assignments,
    halfComplete,
  );
  const warming = exhibition.lifecycle === 'warming';
  const inactive =
    exhibition.status === 'final' ||
    exhibition.lifecycle === 'wrapping' ||
    (!fieldReady && (halfComplete || warming));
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
          data-inactive={inactive}
          style={{ transitionDelay: inactive ? `${fieldInactiveDelayMs}ms` : '0ms' }}
          viewBox="0 55 640 455"
          role="img"
          aria-label={copy.diamond}
        >
          <ParkSurface context={exhibition.parkContext} home={exhibition.home} />
          <ellipse className="field-dirt" cx={mound.x} cy={mound.y} rx="19" ry="11" />
          <path className="home-plate" d="M314 430H326V435L320 440 314 435Z" />
          {occupiedBases.map(({ label, x, y, runner }) => (
            <rect
              key={label}
              className="base"
              x={x - 7}
              y={y - 7}
              width="14"
              height="14"
              transform={`rotate(45 ${x} ${y})`}
            >
              <title>{baseballCopy.baseTitle(label, runner)}</title>
            </rect>
          ))}
          {!warming && (
            <FieldPlayers
              latest={latest}
              animate={animate}
              animateRunners={animation?.animateRunners ?? false}
              halfComplete={halfComplete}
              half={`${position.inning}-${position.batting}`}
              bases={occupiedBases}
              batterNames={allBatters}
              fielderNames={names}
              people={people}
              portraits={fieldPlayerDisplay === 'portraits'}
              assignments={assignments}
              defending={defending}
              batter={batter}
              parkContext={exhibition.parkContext}
            />
          )}
        </svg>
        {pitchInterval && exhibition.status === 'playing' && (
          <PitchIntervalIndicator key={pitchInterval.key} durationMs={pitchInterval.durationMs} />
        )}
        <InlineToast
          label={copy.fieldResult}
          notices={fieldNotices}
          onExpire={onFieldNoticeExpire}
          durationMs={5000}
          className="field-toast"
        />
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

function PitchIntervalIndicator({ durationMs }: { durationMs: number }) {
  return (
    <div
      className="pitch-interval"
      style={{ '--pitch-interval-duration': `${durationMs}ms` } as CSSProperties}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24">
        <g transform="rotate(-90 12 12)">
          <circle className="pitch-interval-track" cx="12" cy="12" r="9" />
          <circle className="pitch-interval-progress" cx="12" cy="12" r="9" />
        </g>
      </svg>
    </div>
  );
}

function fieldView(
  { position, latest, away, home }: FieldExhibition,
  animation: FieldAnimation | null,
  ready: boolean,
) {
  const ended = endedFieldingHalf(latest, position);
  const halfComplete = ended && !ready;
  const animate = !(ready && ended) && latest !== null && latest.sequence === animation?.sequence;
  const displayPlay = !ready && (animate || !position.fielders);
  const { defending, assignments } = fieldAlignment(
    position,
    displayPlay ? latest : null,
    away,
    home,
  );
  return {
    defending,
    latest: displayedEvent(latest, ready, displayPlay || !halfComplete),
    assignments,
    animate,
    halfComplete,
  };
}

function fieldParticipants(
  exhibition: FieldExhibition,
  latest: GameEvent | null,
  defending: ExhibitionTeam,
  assignments: ActiveFielders | undefined,
  halfComplete: boolean,
) {
  const people = fieldPeople(exhibition);
  const side = latest?.batting ?? exhibition.position.batting;
  const battingTeam = side === 'away' ? exhibition.away : exhibition.home;
  const batter = people.get(latest?.batterId ?? exhibition.position.batterId);
  const pitcherId = latest?.pitcherId ?? assignments?.P ?? defending.startingPitcher.id;
  const pitcher = people.get(pitcherId)?.player ?? defending.startingPitcher;
  const point = batterLocation(batter, pitcher.throws);
  return {
    people,
    batter:
      batter && batter.team === battingTeam && !latest?.play && !latest?.contact && !halfComplete
        ? { person: batter, point }
        : undefined,
  };
}

function batterLocation(
  batter: FieldPerson | undefined,
  throws: import('#models/exhibition').ThrowingHand | undefined,
) {
  return {
    x: homePlate.x + (battingHand(batter?.player ?? {}, throws) === 'left' ? 22 : -22),
    y: homePlate.y - 8,
  };
}

function fieldPeople(exhibition: FieldExhibition) {
  const people = new Map<string, FieldPerson>();
  for (const team of [exhibition.away, exhibition.home])
    for (const player of gamePlayers(team)) {
      const appearance = exhibition.playerAppearance?.[player.id];
      people.set(player.id, {
        team,
        player: appearance?.artwork ? { ...player, portrait: appearance.artwork } : player,
      });
    }
  return people;
}

function fieldAlignment(
  position: GamePosition,
  latest: GameEvent | null,
  away: ExhibitionTeam,
  home: ExhibitionTeam,
) {
  return {
    defending: (latest?.batting ?? position.batting) === 'away' ? home : away,
    assignments: latest?.fielders ?? position.fielders,
  };
}

function displayedEvent(latest: GameEvent | null, fieldReady: boolean, visible: boolean) {
  return !fieldReady && visible ? latest : null;
}

function endedFieldingHalf(latest: GameEvent | null, position: GamePosition) {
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
    ...team.lineup.map((player) => [player.position, playerDisplayName(player)] as const),
    ['P', playerDisplayName(team.startingPitcher)],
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
  parkContext,
  people,
  portraits,
  assignments,
  defending,
  batter,
}: {
  latest: GameEvent | null;
  animate: boolean;
  animateRunners: boolean;
  halfComplete: boolean;
  half: string;
  bases: readonly OccupiedBase[];
  batterNames: ReadonlyMap<string, string>;
  fielderNames: ReadonlyMap<string, string>;
  parkContext?: FrozenParkContext;
  people: ReadonlyMap<string, FieldPerson>;
  portraits: boolean;
  assignments?: ActiveFielders;
  defending: ExhibitionTeam;
  batter?: { person: FieldPerson; point: FieldPoint };
}) {
  const sequence = latest?.sequence;
  const timeline = latest ? playTimeline(latest, parkContext) : undefined;
  const starts = projectedFielders(
    parkContext,
    latest && 'defensivePlan' in latest ? latest.defensivePlan : undefined,
  );
  const ballHandlers = new Set(
    (latest?.play?.defense ?? latest?.runnerPlay?.defense)?.map(({ fielder }) => fielder),
  );
  const motion = animate && animateRunners ? timeline?.runners : undefined;

  return (
    <>
      {fielderCodes.map((code) => {
        const recorded = timeline?.fielders.get(code);
        const track = recorded ?? timeline?.supporting.get(code);
        return (
          <Fielder
            key={`${code}-${track ? sequence : 'ready'}`}
            code={code}
            name={fielderNames.get(code)}
            track={track ?? { start: starts[code], steps: [] }}
            animate={animate && (Boolean(recorded) || animateRunners)}
            handledBall={ballHandlers.has(code)}
            backingUp={timeline?.backups?.has(code) ?? false}
            shading={timeline?.shades?.has(code) ?? false}
            person={fielderPerson(code, people, assignments, defending)}
            portrait={portraits}
            portraitOffset={portraits && !fieldPortraitRoom(starts[code], bases, batter?.point)}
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
        people={people}
        portraits={portraits}
      />
      {batter && (
        <Batter
          person={batter.person}
          point={batter.point}
          portrait={portraits}
          name={playerDisplayName(batter.person.player)}
        />
      )}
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

function fielderPerson(
  code: FieldingPosition,
  people: ReadonlyMap<string, FieldPerson>,
  assignments: ActiveFielders | undefined,
  defending: ExhibitionTeam,
) {
  const fallback =
    code === 'P'
      ? defending.startingPitcher
      : defending.lineup.find((player) => player.position === code);
  return people.get(assignments?.[code] ?? fallback?.id ?? '');
}

function fieldPortraitRoom(point: FieldPoint, bases: readonly OccupiedBase[], batter?: FieldPoint) {
  return (
    (!batter || !portraitOverlaps(point, batter)) &&
    !bases.some((base) => base.runnerId && portraitOverlaps(point, runnerPortraitPoint(base)))
  );
}

function FieldRunners({
  half,
  halfComplete,
  sequence,
  bases,
  motion = [],
  names,
  people,
  portraits,
}: {
  half: string;
  halfComplete: boolean;
  sequence?: number;
  bases: readonly OccupiedBase[];
  motion?: readonly RunnerTrack[];
  names: ReadonlyMap<string, string>;
  people: ReadonlyMap<string, FieldPerson>;
  portraits: boolean;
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
      {settled.map(({ label, runner, runnerId, x, y }) => (
        <Runner
          key={label}
          name={runner ?? ''}
          point={{ x, y }}
          stays
          animate={false}
          person={people.get(runnerId ?? '')}
          portrait={portraits}
        />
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
          person={people.get(move.playerId)}
          portrait={portraits}
        />
      ))}
    </g>
  );
}
