import { expect, it } from 'vitest';
import {
  performanceAverages,
  recordedMetric,
  recordedPlayerPerformance,
  type RecordedPerformance,
} from './performance.ts';

const record: RecordedPerformance = {
  batting: { pa: 130, ab: 100, h: 30, bb: 20, hbp: 5, sf: 5, tb: 50 },
  pitching: { outs: 90, er: 10 },
  battingMissing: {},
  pitchingMissing: {},
};

it('keeps unknown exposure metrics separate from known zero opportunities', () => {
  expect(recordedMetric({ pa: 0 }, {}, 'pa')).toBe(0);
  expect(recordedMetric({ pa: 0 }, { pa: 1 }, 'pa')).toBeNull();
  expect(recordedMetric({}, {}, 'pa')).toBeNull();
});

it('keeps unknown batting and earned-run evidence out of merit estimates and league baselines', () => {
  const average = performanceAverages([record]);
  for (const key of ['pa', 'tb', 'hbp']) {
    const unknown = { ...record, battingMissing: { [key]: 1 } };
    expect(recordedPlayerPerformance('batter', unknown, average)).toEqual({
      sample: 0,
      valueAboveAverage: null,
    });
    expect(performanceAverages([record, unknown])).toEqual(average);
  }
  const unknown = { ...record, pitching: { outs: 90 }, pitchingMissing: { er: 1 } };
  expect(recordedPlayerPerformance('pitcher', unknown, average)).toEqual({
    sample: 0,
    valueAboveAverage: null,
  });
  expect(performanceAverages([record, unknown])).toEqual(average);
});

it('retains known zero earned runs and compares complete performances', () => {
  const average = performanceAverages([record]);
  expect(recordedPlayerPerformance('batter', record, average)).toEqual({
    sample: 130,
    valueAboveAverage: 0,
  });
  expect(
    recordedPlayerPerformance('pitcher', { ...record, pitching: { outs: 90, er: 0 } }, average),
  ).toEqual({ sample: 90, valueAboveAverage: 3 });
  expect(performanceAverages([])).toEqual({ batting: undefined, pitching: undefined });
});
