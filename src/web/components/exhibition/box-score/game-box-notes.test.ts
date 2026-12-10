import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { createScorecard } from '#simulation/scoring/score-game';
import { BattingNotes, PitchingNotes } from './game-box-notes.tsx';

it('hides zero and unavailable notes while keeping counts such as 0-for-3 with runners in scoring position', () => {
  const team = exhibitionFixture.away;
  const score = createScorecard(exhibitionFixture, 3).boxScore().away;
  const details = score.details!;
  const batting = renderToStaticMarkup(
    createElement(BattingNotes, {
      team,
      score: {
        ...score,
        details: { ...details, risp: { hits: 0, atBats: 3 }, leftOnBase: 0 },
      },
    }),
  );
  expect(batting).toContain('0–3');
  expect(batting).not.toContain('Hit by pitch');
  expect(batting).not.toContain('Left on base');

  const pitching = (hitBatters: number) =>
    renderToStaticMarkup(
      createElement(PitchingNotes, {
        team,
        score: {
          ...score,
          pitchingAppearances: undefined,
          pitching: { ...score.pitching, pitches: 7 },
          details: { ...details, pitching: { ...details.pitching, strikes: 0, hitBatters } },
        },
      }),
    );
  expect(pitching(0)).toContain('Reyes 7–0');
  expect(pitching(0)).not.toContain('Hit batters');
  expect(pitching(1)).toContain('Hit batters');
});

it('shows pitches and strikes for each appearance in order', () => {
  const team = exhibitionFixture.away;
  const score = createScorecard(exhibitionFixture, 3).boxScore().away;
  const lines = [team.startingPitcher, team.lineup[1]].map(({ id }, index) => ({
    ...score.pitching,
    playerId: id,
    started: index === 0,
    pitches: 20 - index * 10,
    details: {
      strikes: 12 - index * 6,
      battersFaced: 4,
      homeRunsAllowed: 0,
      groundOuts: 0,
      airOuts: 0,
    },
  }));
  const markup = renderToStaticMarkup(
    createElement(PitchingNotes, {
      team,
      score: {
        ...score,
        pitching: { ...score.pitching, pitches: 30 },
        details: { batting: {}, pitching: { strikes: 18 } },
        pitchingAppearances: lines,
      },
    }),
  );
  expect(markup).toContain('Reyes 20–12 · Park 10–6');
  expect(markup).not.toContain('30–18');
});

it('formats passed balls as pitching notes and hides zero or unavailable counts', () => {
  const team = exhibitionFixture.away;
  const score = createScorecard(exhibitionFixture, 4).boxScore().away;
  const catcher = {
    playerId: team.lineup.find((player) => player.position === 'C')!.id,
    position: 'C' as const,
    games: 1,
    starts: 1,
    outs: 3,
    putouts: 0,
    assists: 0,
    errors: 0,
    doublePlays: 0,
  };
  const render = (passedBalls?: number) =>
    renderToStaticMarkup(
      createElement(PitchingNotes, {
        team,
        score: { ...score, fielding: [{ ...catcher, passedBalls }] },
      }),
    );
  expect(render(2)).toMatch(/<dt>PB<\/dt><dd>[^<]+ 2<\/dd>/);
  expect(render(0)).not.toContain('<dt>PB</dt>');
  expect(render()).not.toContain('<dt>PB</dt>');
});

it('shows pitching incidents by pitcher and omits zero or unavailable counts', () => {
  const team = exhibitionFixture.away;
  const score = createScorecard(exhibitionFixture, 4).boxScore().away;
  const lines = [team.startingPitcher, team.lineup[1]].map(({ id }, index) => ({
    ...score.pitching,
    playerId: id,
    started: index === 0,
    details: {
      strikes: 0,
      battersFaced: 0,
      homeRunsAllowed: 0,
      groundOuts: 0,
      airOuts: 0,
      wildPitches: index + 1,
      balks: index,
      pickoffs: 0,
    },
  }));
  const markup = renderToStaticMarkup(
    createElement(PitchingNotes, { team, score: { ...score, pitchingAppearances: lines } }),
  );
  expect(markup).toContain('<dt>WP</dt><dd>Reyes 1 · Park 2</dd>');
  expect(markup).toContain('<dt>BK</dt><dd>Park 1</dd>');
  expect(markup).not.toContain('<dt>PK</dt>');
});
