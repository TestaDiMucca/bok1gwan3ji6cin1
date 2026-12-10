import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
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

it('shows a saved Sun debut with a link to the team and season', () => {
  const html = renderToStaticMarkup(
    createElement(
      MemoryRouter,
      {},
      createElement(PlayerProfileBio, {
        biography: {},
        positions: [],
        debut: {
          team: { id: 'team', name: 'Otters', leagueId: 'league' },
          season: { number: 2, name: 'Summer Series', abbreviation: 'SUM' },
        },
      }),
    ),
  );
  expect(html).toContain('<dt>Sun league debut</dt>');
  expect(html).toContain('/teams/team?season=2&amp;league=league');
  expect(html).toContain('Otters');
  expect(html).toContain('Summer Series');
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
