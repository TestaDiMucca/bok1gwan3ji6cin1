import { describe, expect, it } from 'vitest';
import type { BattedBall, DefensiveTouch, GamePitchEvent, PitchOutcome, PlayOutcome, RunnerMove } from '#models/game-result';
import { motionGeometry } from './field-motion.ts';
import { fieldBases, fielders, homePlate, projectField } from './field-projection.ts';
import { playTimeline } from './play-timeline.ts';

const pitch = { kind: 'fastball', velocity: 93, x: 0, y: 0, countBefore: { balls: 0, strikes: 0 } } as const;
const contact: BattedBall = { x: -0.22, y: 0.33, kind: 'groundBall', launchAngle: -9 };

function eventWithPitch(outcome: PitchOutcome): GamePitchEvent {
  return { sequence: 1, inning: 1, batting: 'away', batterId: 'batter', pitch: { ...pitch, outcome } };
}

function fieldedPlay(outcome: PlayOutcome, defense: DefensiveTouch[], runners: RunnerMove[]): GamePitchEvent {
  const event = eventWithPitch('inPlay');
  return { ...event, contact, play: {
    inning: 1, batting: 'away', batterId: event.batterId, outcome, outsRecorded: defense.filter(({ retires }) => retires).length,
    scoredPlayerIds: [], pitches: [event.pitch], defense, runners,
  } };
}

describe('field timelines', () => {
  it.each(['ball', 'calledStrike', 'swingingStrike'] as const)('takes a %s across the plate to the catcher', (outcome) => {
    const { ball } = playTimeline(eventWithPitch(outcome));
    expect(ball.steps.map(({ point }) => point)).toEqual([homePlate, fielders.C]);
    expect(motionGeometry(ball).end).toEqual(fielders.C);
  });

  it('keeps an ordinary foul separate from a catcher reception', () => {
    expect(motionGeometry(playTimeline(eventWithPitch('foul')).ball).end).toEqual(homePlate);
  });

  it('uses ordered throws for a two-out play and retires each runner short of the receiving base', () => {
    const event = fieldedPlay('groundout', [
      { fielder: 'SS', at: { kind: 'contact' } },
      { fielder: '2B', at: { kind: 'base', base: 2 }, retires: 'lead' },
      { fielder: '1B', at: { kind: 'base', base: 1 }, retires: 'batter' },
    ], [
      { playerId: 'lead', from: 1, to: 2, result: 'out' },
      { playerId: 'batter', from: 0, to: 1, result: 'out' },
    ]);
    const timeline = playTimeline(event);
    expect(timeline.ball.steps.map(({ point }) => point)).toEqual([
      homePlate, projectField(contact), projectField(contact), fieldBases[2], fieldBases[2], fieldBases[1],
    ]);
    const geometry = motionGeometry(timeline.ball).motion;
    const keyPoints = geometry?.keyPoints.split(';').map(Number);
    expect(keyPoints?.[2]).toBe(keyPoints?.[3]);
    expect(keyPoints?.[4]).toBe(keyPoints?.[5]);
    expect(timeline.fielders.get('2B')?.steps.at(-1)?.point).toEqual(fieldBases[2]);
    expect(timeline.fielders.get('1B')?.steps.at(-1)?.point).toEqual(fieldBases[1]);
    expect(timeline.runners[0].track.steps.at(-1)).toMatchObject({ at: timeline.ball.steps[3].at });
    expect(timeline.runners[0].track.steps.at(-1)?.point).not.toEqual(fieldBases[2]);
  });

  it('keeps an outfield return separate from a retirement and routes advances through each bag', () => {
    const event = fieldedPlay('double', [
      { fielder: 'RF', at: { kind: 'contact' } },
      { fielder: '2B', at: { kind: 'position' } },
    ], [{ playerId: 'batter', from: 0, to: 2, result: 'safe' }]);
    const timeline = playTimeline(event);
    expect(motionGeometry(timeline.ball).end).toEqual(fielders['2B']);
    expect(timeline.runners[0].track.steps.map(({ point }) => point)).toEqual([homePlate, fieldBases[1], fieldBases[2]]);
  });

  it('can represent an outfield assist through a cutoff without changing the scoring model', () => {
    const event = fieldedPlay('single', [
      { fielder: 'LF', at: { kind: 'contact' } },
      { fielder: 'SS', at: { kind: 'position' } },
      { fielder: '3B', at: { kind: 'base', base: 3 }, retires: 'lead' },
    ], [{ playerId: 'lead', from: 1, to: 3, result: 'out' }]);
    const timeline = playTimeline(event);
    expect(timeline.ball.steps.map(({ point }) => point)).toContain(fielders.SS);
    expect(motionGeometry(timeline.ball).end).toEqual(fieldBases[3]);
    expect(timeline.runners[0].track.steps.map(({ point }) => point)).toContain(fieldBases[2]);
    expect(timeline.runners[0].track.steps.at(-1)?.at).toBe(timeline.ball.steps.at(-1)?.at);
  });
});
