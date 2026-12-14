import { expect, it } from 'vitest';
import { displayPlayerName } from './display-name.ts';

it('presents romanized legacy names while preserving family-name order and the stored spelling', () => {
  const saved = { id: 'pitcher', name: '陳 志明', lastName: '陳', firstName: '志明' };
  expect(displayPlayerName(saved)).toEqual({
    id: 'pitcher',
    name: 'Chen Zhiming',
    lastName: 'Chen',
    firstName: 'Zhiming',
  });
  expect(saved.name).toBe('陳 志明');
  expect(displayPlayerName({ name: '김 민준', lastName: '김', firstName: '민준' }).name).toBe(
    'Kim Minjun',
  );
  expect(
    displayPlayerName({ name: '佐藤 さくら', lastName: '佐藤', firstName: 'さくら' }).name,
  ).toBe('Sato Sakura');
  const russian = { name: 'Александр Волков', firstName: 'Александр', lastName: 'Волков' };
  expect(displayPlayerName(russian)).toEqual({
    name: 'Aleksandr Volkov',
    firstName: 'Aleksandr',
    lastName: 'Volkov',
  });
  expect(russian.name).toBe('Александр Волков');
  expect(displayPlayerName({ name: 'Andrés Marín' }).name).toBe('Andrés Marín');
});
