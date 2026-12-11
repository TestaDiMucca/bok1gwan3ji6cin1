import { expect, it } from 'vitest';
import { clubNicknameWithAdjective } from './club-name.ts';

it('adds an adjective on draws below ten percent and leaves other nicknames unchanged', () => {
  const prefixDraws = [0.099, 0];
  const prefixed = clubNicknameWithAdjective('Aviators', () => prefixDraws.shift()!);
  expect(prefixed).toBe('Mighty Aviators');

  expect(clubNicknameWithAdjective('Aviators', () => 0.1)).toBe('Aviators');
});
