import type { PitchDecisionObservation } from '#simulation/game-v3';
import { pitchSequence } from '#simulation/decisions/pitch-contact/pitch-response';
import { pitchSelectionV1 } from '#data/simulation/profiles/slice1/standard-v17';
import type { GameEvent } from '#models/game-result';

function counts() {
  return {
    pitches: 0,
    velocitySum: 0,
    swings: 0,
    contacts: 0,
    fouls: 0,
    inPlay: 0,
    balls: 0,
    calledStrikes: 0,
    hitByPitch: 0,
    outsidePitches: 0,
    outsideSwings: 0,
    fairContacts: 0,
    groundBalls: 0,
  };
}

type Counts = ReturnType<typeof counts>;

function locationBand(x: number, y: number) {
  const radius = Math.max(Math.abs(x), Math.abs(y));
  return radius <= 0.5 ? 'center' : radius <= 1 ? 'edge' : radius <= 1.35 ? 'near' : 'far';
}

export function createPitchDiagnostics() {
  const total = counts();
  const groups = new Map<string, Counts>();

  function record({
    pitch,
    target,
    intent,
    batter,
    previous,
    policy,
    pitcherRole,
    pitcherHand,
    battingHand,
  }: PitchDecisionObservation) {
    if (pitch.intentional) return;
    const radius = Math.max(Math.abs(pitch.x), Math.abs(pitch.y));
    const location = locationBand(pitch.x, pitch.y);
    const band = (value = 0) => (value < -0.33 ? 'low' : value > 0.33 ? 'high' : 'neutral');
    const sequence = pitchSequence(pitch, previous, policy ?? pitchSelectionV1);
    const keys = [
      `count/${pitch.countBefore.balls}-${pitch.countBefore.strikes}`,
      `intent/${intent}`,
      `location/${location}`,
      `target/${locationBand(target.x, target.y)}`,
      `kind/${pitch.kind}`,
      `roleKind/${pitcherRole ?? 'unknown'}/${pitch.kind}`,
      `roleHandKind/${pitcherRole ?? 'unknown'}/${pitcherHand ?? 'unknown'}/${battingHand ?? 'unknown'}/${pitch.kind}`,
      `batterHand/${batter.bats ?? 'unknown'}`,
      `reads/${band(batter.traits?.reads)}`,
      `risk/${band(batter.traits?.riskAppetite)}`,
      `sequence/${sequence}`,
      `countIntent/${pitch.countBefore.balls}-${pitch.countBefore.strikes}/${intent}`,
      `countKind/${pitch.countBefore.balls}-${pitch.countBefore.strikes}/${pitch.kind}`,
      `countLocation/${pitch.countBefore.balls}-${pitch.countBefore.strikes}/${location}`,
      `intentLocation/${intent}/${location}`,
      `locationReads/${location}/${band(batter.traits?.reads)}`,
      `locationRisk/${location}/${band(batter.traits?.riskAppetite)}`,
    ];
    update(total);
    for (const key of keys) {
      const group = groups.get(key) ?? counts();
      update(group);
      groups.set(key, group);
    }
    function update(value: Counts) {
      value.pitches++;
      value.velocitySum += pitch.velocity;
      const foul = pitch.outcome === 'foul' || pitch.outcome === 'foulBunt';
      const swing = foul || ['swingingStrike', 'foulTip', 'inPlay'].includes(pitch.outcome);
      value.swings += Number(swing);
      value.contacts += Number(foul || pitch.outcome === 'foulTip' || pitch.outcome === 'inPlay');
      value.fouls += Number(foul);
      value.inPlay += Number(pitch.outcome === 'inPlay');
      value.balls += Number(pitch.outcome === 'ball');
      value.calledStrikes += Number(pitch.outcome === 'calledStrike');
      value.hitByPitch += Number(pitch.outcome === 'hitByPitch');
      value.outsidePitches += Number(radius > 1);
      value.outsideSwings += Number(radius > 1 && swing);
    }
  }

  function recordContact(event: GameEvent) {
    if (
      !event.pitch ||
      event.pitch.intentional ||
      event.pitch.outcome !== 'inPlay' ||
      !event.contact
    )
      return;
    const group = groups.get(`kind/${event.pitch.kind}`) ?? counts();
    for (const value of [total, group]) {
      value.fairContacts++;
      value.groundBalls += Number(event.contact.kind === 'groundBall');
    }
    groups.set(`kind/${event.pitch.kind}`, group);
  }

  function merge(report: PitchDiagnostics) {
    addCounts(total, report.total);
    for (const [key, value] of Object.entries(report.groups)) {
      const group = groups.get(key) ?? counts();
      addCounts(group, value);
      groups.set(key, group);
    }
  }

  return {
    record,
    recordContact,
    merge,
    report: () => ({
      total,
      groups: Object.fromEntries([...groups].sort(([a], [b]) => a.localeCompare(b))),
    }),
  };
}

export type PitchDiagnostics = { total: Counts; groups: Record<string, Counts> };

function addCounts(target: Counts, source: Counts) {
  for (const key of Object.keys(target) as (keyof Counts)[]) target[key] += source[key] ?? 0;
}
