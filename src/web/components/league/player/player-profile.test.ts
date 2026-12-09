import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PlayerProfileBio, PlayerQuirks, ScoutingReport } from './player-profile.tsx';
import type { ScoutingReport as Report } from '#models/scouting';

it('only displays a scouting grade when an evaluation exists', () => {
  expect(renderToStaticMarkup(createElement(ScoutingReport, {}))).not.toContain(
    'League-relative scouting grade',
  );
  expect(renderToStaticMarkup(createElement(ScoutingReport, { grade: 'B' }))).toContain(
    'League-relative scouting grade: B',
  );
});

it('shows season performance alongside traits with explicit small-sample and missing-data states', () => {
  const report: Report = {
    seasonId: 'continental-1',
    leagueId: 'continental',
    games: 12,
    updatedAt: Date.now() - 60 * 60 * 1000,
    total: { status: 'ready', percentile: 95, grade: 'A' },
    batting: { status: 'ready', percentile: 80, grade: 'B' },
    fielding: { status: 'unavailable' },
    pitching: { status: 'insufficient' },
  };
  const html = renderToStaticMarkup(
    createElement(ScoutingReport, { traits: { speed: 0.5 }, report }),
  );
  expect(html).toContain('Five scouting traits');
  expect(html).toContain('Grading');
  expect(html).toContain('Updated 1 hour ago');
  expect(html).not.toContain('Through 12 regular-season league games');
  expect(html).not.toContain('Compared with qualifying players');
  expect(html).toContain('95%');
  expect(html).toContain('Fielding');
  expect(html).toContain('Unavailable');
  expect(html).toContain('Insufficient data');
  expect(html).not.toMatch(/WAR|worthScore|potential/);
});

it('renders a dedicated quirks section and the implicit cosmetic quirk once', () => {
  const html = renderToStaticMarkup(
    createElement(PlayerQuirks, {
      quirks: [
        { key: 'clutch', strength: 0.5 },
        { key: 'loveForTheGame', strength: 0 },
      ],
    }),
  );
  expect(html).toContain('aria-label="Quirks"');
  expect(html).toContain('Clutch');
  expect(html.match(/Love for the Game/g)).toHaveLength(1);
  expect(html).toContain('<h3 id="player-quirks-heading">Quirks</h3>');
  expect(html).not.toContain('scouting-scores');
});

it('uses the shared bio order and all natural positions without an affiliation', () => {
  const html = renderToStaticMarkup(
    createElement(PlayerProfileBio, {
      biography: { bats: 'left', throws: 'right', nickname: 'Ace', age: 24 },
      positions: ['SS', '2B', 'P'],
    }),
  );
  expect(html).toContain('<dt>Position</dt><dd>SS / 2B / P</dd>');
  expect(html.indexOf('<dt>Position</dt>')).toBeLessThan(html.indexOf('<dt>Age</dt>'));
  expect(html).not.toContain('<dt>Team</dt>');
});

it('shows Not scouted without a comparison league while signed players can await review', () => {
  const unsigned = renderToStaticMarkup(
    createElement(ScoutingReport, { hasLeague: false, grade: 'B' }),
  );
  expect(unsigned).toContain('Not scouted');
  expect(unsigned).not.toContain('Awaiting the next scouting review.');
  expect(unsigned).not.toContain('League-relative scouting grade');
  expect(renderToStaticMarkup(createElement(ScoutingReport, {}))).toContain(
    'Awaiting the next scouting review.',
  );
});
