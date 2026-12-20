import { baseCoordinates } from '#helpers/field-layout';
import type { Random } from '#helpers/random';
import type { ExhibitionTeam } from '#models/exhibition';
import type { BaseNumber, BattedBall, FieldingTiming, LiveBallRuling } from '#models/game-result';
import type { V3Tuning } from '#simulation/models/v3-tuning';
import { receiveAt } from '#simulation/decisions/defense/fielding';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';
import { fielderAt } from '#simulation/rules/assignments';
import type { AdvancedPlayContext } from '#simulation/rules/advanced-plays';
import { finalizeLiveBall, type TimedPlayAction } from '#simulation/rules/live-ball-rulings';
import { isHit, type ResolvedPlay } from '#simulation/rules/play-resolution';

/** A missed advancing base is enforceable only when the defense appeals in time. */
export function appealMissedBase(
  play: ResolvedPlay,
  contact: BattedBall | undefined,
  context: AdvancedPlayContext,
  offense: ExhibitionTeam,
  defense: ExhibitionTeam,
  tuning: V3Tuning,
  draw: (stage: string) => Random,
) {
  const policy = tuning.coordinatedAir;
  const race = tuning.forceRace;
  const timing = contact?.fielding;
  if (
    !policy?.missedBaseChance ||
    !race ||
    !contact ||
    !timing ||
    timing.possessionMs === undefined ||
    timing.misplay ||
    !isHit(play.outcome) ||
    play.outcome === 'homeRun' ||
    play.outsRecorded
  )
    return;
  for (const [index, id] of context.bases.entries()) {
    if (!id || !advanced(play, id)) continue;
    const target = (index + 2) as BaseNumber;
    const destination = play.bases.indexOf(id) + 1 || (play.scoredPlayerIds.includes(id) ? 4 : 0);
    if (
      destination < target ||
      draw('missed-base-' + target)() >= policy.missedBaseChance ||
      draw('missed-base-appeal-' + target)() >= policy.appealChance
    )
      continue;
    return buildAppeal(play, contact, timing, context, offense, defense, race, id, target);
  }
}

function advanced(play: ResolvedPlay, id: string) {
  return play.bases.includes(id) || play.scoredPlayerIds.includes(id);
}

function buildAppeal(
  play: ResolvedPlay,
  contact: BattedBall,
  timing: FieldingTiming,
  context: AdvancedPlayContext,
  offense: ExhibitionTeam,
  defense: ExhibitionTeam,
  race: NonNullable<V3Tuning['forceRace']>,
  id: string,
  target: BaseNumber,
) {
  const fielder = timing.fielder;
  const holder = fielderAt(defense, fielder);
  if (!holder) return;
  const speed = race.throwSpeed * (1 + race.armEffect * boundedRating(holder.fieldingProfile?.arm));
  const passed =
    race.runnerMs /
    (1 +
      race.speedEffect *
        boundedRating(offense.lineup.find((player) => player.id === id)?.traits?.speed));
  const point = baseCoordinates[target];
  const release = Math.max(timing.possessionMs!, passed) + race.relayExchangeMs;
  const receive = release + (1000 * Math.hypot(point.x - contact.x, point.y - contact.y)) / speed;
  const receiver = receiveAt(target, fielder, contact);
  const actions: TimedPlayAction[] = play.scoredPlayerIds.map((playerId) => ({
    atMs:
      ((3 - context.bases.indexOf(playerId)) * race.runnerMs) /
      (1 +
        race.speedEffect *
          boundedRating(offense.lineup.find((player) => player.id === playerId)?.traits?.speed)),
    action: { type: 'run', playerId },
  }));
  actions.push({
    atMs: receive,
    appeal: 'missedBase',
    action: { type: 'out', playerId: id, base: target, kind: 'tag' },
  });
  const evidence: LiveBallRuling[] = [
    { kind: 'possession', atMs: timing.possessionMs!, playerId: holder.id },
    { kind: 'appeal', atMs: receive, playerId: id, base: target, reason: 'missedBase' },
  ];
  const resolved = finalizeLiveBall(play.outcome, context, play.bases, actions, evidence);
  const forcedMiss = resolved.actions?.some(
    (action) => action.type === 'out' && action.kind === 'force',
  );
  return {
    play: {
      ...resolved,
      outcome: forcedMiss ? ('fieldersChoice' as const) : resolved.outcome,
      liveBallDefense: [
        { fielder, at: { kind: 'contact' as const } },
        { fielder: receiver, at: { kind: 'base' as const, base: target }, retires: id },
      ],
    },
    contact: {
      ...contact,
      motion: [
        {
          kind: contact.kind === 'groundBall' ? ('roll' as const) : ('flight' as const),
          from: baseCoordinates[4],
          to: { x: contact.x, y: contact.y },
          startMs: 0,
          endMs: timing.ballArrivalMs,
        },
        {
          kind: receiver === fielder ? ('carry' as const) : ('throw' as const),
          from: { x: contact.x, y: contact.y },
          to: point,
          startMs: release,
          endMs: receive,
        },
      ],
    },
  };
}
