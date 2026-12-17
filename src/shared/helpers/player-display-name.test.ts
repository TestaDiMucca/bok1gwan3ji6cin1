import { expect, it } from 'vitest';
import { playerDisplayName } from './player-display-name.ts';

it('preserves recorded name order and leaves incomplete names unchanged', () => {
  const player = { name: 'Alex Rivera', firstName: 'Alex', lastName: 'Rivera', nickname: 'Ace' };
  expect(playerDisplayName(player)).toBe('Alex "Ace" Rivera');
  expect(playerDisplayName({ ...player, name: 'Rivera Alex' })).toBe('Rivera "Ace" Alex');
  expect(playerDisplayName({ ...player, nickname: ' ' })).toBe('Alex Rivera');
  expect(playerDisplayName({ name: 'Alex Rivera', nickname: 'Ace' })).toBe('Alex Rivera');
});
