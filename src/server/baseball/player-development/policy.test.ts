import { describe, expect, it } from 'vitest';
import {
  canBecomeDh,
  hasParticipation,
  positionDecision,
  type PositionEvidence,
} from './policy.ts';

const evidence = (overrides: Partial<PositionEvidence> = {}): PositionEvidence => ({
  plateAppearances: 20,
  fieldingComplete: true,
  outs: { SS: 54 },
  ...overrides,
});
const shortstop = {
  position: 'SS',
  throws: 'right',
  secondaryPositions: ['C', '2B', '3B'],
  trainedPositions: ['SS', 'C', '2B', '3B'],
} as const;

describe('position development', () => {
  it('moves a qualified, regularly used DH away from an unused fielding role', () => {
    const dh = evidence({
      designatedHitterStarts: 20,
      battingGrade: 'C',
      outs: { SS: 12, DH: 0 },
    });
    expect(canBecomeDh(dh)).toBe(true);
    expect(positionDecision(shortstop, dh, 42, 's', 'p', true, 0)).toEqual({
      outcome: 'converted',
      positions: {
        position: 'DH',
        trainedPositions: ['2B', '3B', 'C', 'SS'],
        secondaryPositions: ['2B', '3B', 'C', 'SS'],
      },
    });
    expect(positionDecision(shortstop, dh, 42, 's', 'p', false, 0)).toBeUndefined();
    const catcher = positionDecision(
      { position: 'C', throws: 'right' },
      dh,
      42,
      's',
      'catcher',
      true,
      0,
    );
    expect(catcher?.positions).toEqual({
      position: 'DH',
      trainedPositions: ['C'],
      secondaryPositions: ['C'],
    });
    for (const change of [
      { designatedHitterStarts: 19 },
      { battingGrade: 'D' as const },
      { battingGrade: undefined },
      { fieldingComplete: false },
      { outs: { SS: 54 } },
    ])
      expect(canBecomeDh({ ...dh, ...change })).toBe(false);
  });

  it('requires either minimum ordinary participation threshold', () => {
    expect(hasParticipation(evidence({ plateAppearances: 19, outs: { SS: 161, DH: 500 } }))).toBe(
      false,
    );
    expect(hasParticipation(evidence({ plateAppearances: 0, outs: { SS: 162 } }))).toBe(true);
    expect(
      hasParticipation(
        evidence({ plateAppearances: 0, fieldingComplete: false, outs: { SS: 162 } }),
      ),
    ).toBe(false);
    expect(hasParticipation(evidence({ outs: {} }))).toBe(true);
  });

  it('removes one unused secondary first, preserving primary and catcher', () => {
    const result = positionDecision(shortstop, evidence(), 42, 'season', 'player', true, 1)!;
    expect(result.outcome).toBe('removed');
    expect(result.positions.position).toBe('SS');
    expect(result.positions.trainedPositions).toEqual(expect.arrayContaining(['C', 'SS']));
    expect(result.positions.trainedPositions).toHaveLength(3);
    expect(positionDecision(shortstop, evidence(), 42, 'season', 'player', true, 1)).toEqual(
      result,
    );
  });

  it('does not remove with incomplete data or without a retained used position', () => {
    expect(
      positionDecision(shortstop, evidence({ fieldingComplete: false }), 42, 's', 'p', true, 0),
    ).toBeUndefined();
    expect(
      positionDecision(shortstop, evidence({ outs: { SS: 53 } }), 42, 's', 'p', true, 0),
    ).toBeUndefined();
    expect(positionDecision(shortstop, evidence(), 42, 's', 'p', false, 0)).toBeUndefined();
  });

  it('awards only one related, untrained, handedness-eligible position', () => {
    const player = { position: 'DH', throws: 'left', trainedPositions: ['1B', 'LF'] } as const;
    const result = positionDecision(
      player,
      evidence({ outs: {} }),
      42,
      'season',
      'player',
      true,
      1,
    )!;
    expect(result.outcome).toBe('added');
    expect(result.positions.trainedPositions).toEqual(['1B', 'LF', 'RF']);
    expect(result.positions.secondaryPositions).toEqual(['1B', 'LF', 'RF']);
    expect(
      positionDecision(
        { ...player, trainedPositions: ['1B', 'LF', 'RF'] },
        evidence(),
        42,
        's',
        'p',
        false,
        1,
      ),
    ).toBeUndefined();
    expect(positionDecision(player, evidence(), 42, 's', 'p', false, 0)).toBeUndefined();
  });

  it('never awards catcher or changes a pitcher', () => {
    expect(
      positionDecision({ position: 'P', throws: 'right' }, evidence(), 1, 's', 'p', true, 1),
    ).toBeUndefined();
    const result = positionDecision(
      { position: '1B', throws: 'right' },
      evidence({ outs: {} }),
      1,
      's',
      'p',
      true,
      1,
    )!;
    expect(result.positions.trainedPositions).not.toContain('C');
  });
});
