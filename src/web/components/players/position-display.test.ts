import { expect, it } from 'vitest';
import { displayPositions } from './position-display.tsx';

it('collapses all outfield positions while preserving other positions', () => {
  expect(displayPositions(['RF', 'LF', 'CF'])).toEqual(['OF']);
  expect(displayPositions(['C', 'RF', 'LF', 'CF', '1B'])).toEqual(['C', 'OF', '1B']);
});

it('keeps partial outfield positions unchanged', () => {
  expect(displayPositions(['RF', 'LF'])).toEqual(['RF', 'LF']);
});
