import { expect, it } from 'vitest';
import type { MapPolygon } from '#models/world-map';
import { onLand } from '#helpers/world-map';
import { railPath, waterMeasure } from './geometry.ts';
import { generateRailNetwork } from './network.ts';

const rectangle = (left: number, top: number, right: number, bottom: number): MapPolygon => [
  [left, top],
  [right, top],
  [right, bottom],
  [left, bottom],
];

it('measures water between land polygon edges and uses the correct limit for each service', () => {
  const land = [rectangle(0, 0, 25, 80), rectangle(35, 0, 80, 80)];
  const crossing = waterMeasure(land);
  expect(crossing([10, 20], [60, 20])).toBeCloseTo(10);
  expect(crossing([25, 2], [25, 75])).toBe(0);
  const network = generateRailNetwork(
    [
      { id: 'west', position: [10, 20], tier: 'topLevel' },
      { id: 'east', position: [60, 20], tier: 'lowerLevel' },
      { id: 'town', position: [10, 37], tier: 'moonLevel' },
      { id: 'remote', position: [345, 415], tier: 'hometownOnly' },
    ],
    land,
  );
  expect(network.lines).toEqual([
    expect.objectContaining({ kind: 'heavy', stops: ['east', 'west'] }),
    expect.objectContaining({ kind: 'metro', stops: ['town', 'west'] }),
  ]);
  expect(network.stations.find(({ cityId }) => cityId === 'west')?.services).toEqual([
    'heavy',
    'metro',
  ]);
  expect(network.stations.find(({ cityId }) => cityId === 'remote')?.gap).toBe('no-nearby-city');
  expect(
    generateRailNetwork(
      [
        { id: 'one', position: [10, 20], tier: 'moonLevel' },
        { id: 'two', position: [60, 20], tier: 'moonLevel' },
      ],
      land,
    ).stations.every(({ gap }) => gap === 'no-valid-route'),
  ).toBe(true);
});

it('chooses a land bend and rejects a heavy rail bend below 90 degrees', () => {
  const whole = rectangle(0, 0, 200, 200);
  const land = [rectangle(0, 0, 40, 200), rectangle(60, 0, 200, 200), rectangle(35, 65, 65, 200)];
  const crossing = waterMeasure(land);
  const pointOnLand = ([x, y]: readonly [number, number]) => onLand(x, y, land);
  const start = [20, 60] as const;
  const end = [80, 60] as const;
  const path = railPath(start, end, crossing, 12, 180, true, pointOnLand);
  expect(path).toEqual([start, [50, 70], end]);
  expect(crossing(start, path![1]) + crossing(path![1], end)).toBe(0);

  const steepLand = [
    rectangle(0, 0, 45, 200),
    rectangle(55, 0, 200, 200),
    rectangle(40, 82, 60, 200),
  ];
  const steepCrossing = waterMeasure(steepLand);
  const onSteepLand = ([x, y]: readonly [number, number]) => onLand(x, y, steepLand);
  expect(railPath([35, 60], [65, 60], steepCrossing, 0, 180, false, onSteepLand)).toHaveLength(3);
  expect(railPath([35, 60], [65, 60], steepCrossing, 0, 180, true, onSteepLand)).toBeUndefined();
  expect(waterMeasure([whole])([40, 40], [70, 70])).toBe(0);
});

it('leaves coincident cities disconnected when there is no other station', () => {
  const network = generateRailNetwork(
    [
      { id: 'one', position: [10, 20], tier: 'topLevel' },
      { id: 'two', position: [10, 20], tier: 'lowerLevel' },
    ],
    [rectangle(0, 0, 80, 80)],
  );
  expect(network.lines).toHaveLength(0);
  expect(network.stations.every(({ gap }) => gap === 'no-nearby-city')).toBe(true);
});
