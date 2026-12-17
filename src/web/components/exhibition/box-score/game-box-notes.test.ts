import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { createScorecard } from '#simulation/scoring/score-game';
import { BaserunningNotes, BattingNotes, FieldingNotes, PitchingNotes } from './game-box-notes.tsx';
import type { FieldingLine, PlateAppearanceEvent } from '#models/game-result';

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

it('groups steals, caught stealing and runner pickoffs under baserunning notes', () => {
  const { away: team, home: opponent } = exhibitionFixture;
  const box = createScorecard(exhibitionFixture, 3).boxScore();
  const batter = team.lineup[0];
  const runner = team.lineup[1];
  const score = {
    ...box.away,
    batting: [batter, runner].map(({ id }) => ({
      playerId: id,
      atBats: 0,
      runs: 0,
      hits: 0,
      runsBattedIn: 0,
      walks: 0,
      strikeouts: 0,
    })),
    details: {
      ...box.away.details!,
      batting: {
        [batter.id]: {
          doubles: 0,
          triples: 0,
          homeRuns: 0,
          totalBases: 0,
          stolenBases: 2,
          caughtStealing: 1,
        },
      },
    },
  };
  const pickoff = {
    kind: 'pickoff' as const,
    batting: 'away' as const,
    inning: 1,
    pitcherId: 'pitcher',
    defense: [],
    actions: [{ type: 'out' as const, runnerId: runner.id, from: 1 as const, at: 1 as const }],
  };
  const result = {
    ...box,
    plays: [],
    incidents: [
      pickoff,
      { ...pickoff, kind: 'pickoffError' as const },
      { ...pickoff, batting: 'home' as const },
      {
        ...pickoff,
        actions: [{ type: 'out' as const, runnerId: batter.id, from: 0 as const, at: 1 as const }],
      },
    ],
  };
  const markup = renderToStaticMarkup(
    createElement(BaserunningNotes, {
      team,
      score,
      context: { side: 'away', opponent, result },
    }),
  );
  expect(markup).toContain('<h3>Baserunning notes</h3>');
  expect(markup).toContain('<dt>SB</dt><dd>Marín 2</dd>');
  expect(markup).toContain('<dt>CS</dt><dd>Marín 1</dd>');
  expect(markup).toContain('<dt>PO</dt><dd>Park 1</dd>');
  const batting = renderToStaticMarkup(createElement(BattingNotes, { team, score }));
  expect(batting).not.toContain('<dt>SB</dt>');
  expect(batting).not.toContain('<dt>CS</dt>');
  const live = renderToStaticMarkup(createElement(BaserunningNotes, { team, score }));
  expect(live).not.toContain('<dt>PO</dt>');
});

function fielder(
  playerId: string,
  position: FieldingLine['position'],
  counts: Partial<FieldingLine> = {},
): FieldingLine {
  return {
    playerId,
    position,
    games: 1,
    starts: 1,
    outs: 0,
    putouts: 0,
    assists: 0,
    errors: 0,
    doublePlays: 0,
    ...counts,
  };
}

function fieldPlay(overrides: Partial<PlateAppearanceEvent>): PlateAppearanceEvent {
  return {
    inning: 1,
    batting: 'home',
    batterId: 'niko-sato',
    outcome: 'groundout',
    outsRecorded: 1,
    scoredPlayerIds: [],
    pitches: [],
    runners: [],
    defense: [],
    ...overrides,
  };
}

it('shows fielding notes using recorded throws, double plays and error types', () => {
  const { away: team, home: opponent } = exhibitionFixture;
  const box = createScorecard(exhibitionFixture, 3).boxScore();
  const score = {
    ...box.away,
    fielding: [
      fielder('eli-marin', 'CF', { assists: 1 }),
      fielder('jun-park', 'SS'),
      fielder('daniel-kwan', '2B'),
      fielder('mateo-rios', '1B'),
      fielder('andre-diallo', 'RF', { errors: 1 }),
      fielder('ivo-reyes', 'P', { errors: 1 }),
    ],
  };
  const result = {
    ...box,
    away: score,
    plays: [
      fieldPlay({
        outcome: 'single',
        runners: [{ playerId: 'niko-sato', from: 0, to: 2, result: 'out' }],
        defense: [
          { fielder: 'CF', at: { kind: 'contact' } },
          { fielder: '2B', at: { kind: 'base', base: 2 }, retires: 'niko-sato' },
        ],
      }),
      fieldPlay({
        outcome: 'doublePlay',
        outsRecorded: 2,
        defense: [
          { fielder: 'SS', at: { kind: 'contact' } },
          { fielder: '2B', at: { kind: 'base', base: 2 }, retires: 'lead' },
          { fielder: '1B', at: { kind: 'base', base: 1 }, retires: 'batter' },
          { fielder: 'RF', at: { kind: 'position' } },
        ],
      }),
      fieldPlay({
        outcome: 'reachedOnError',
        contact: {
          x: 0,
          y: 0,
          launchAngle: 0,
          kind: 'groundBall',
          fielding: {
            fielder: 'RF',
            reactionMs: 0,
            arrivalMs: 0,
            ballArrivalMs: 0,
            misplay: 'muff',
          },
        },
      }),
    ],
    incidents: [
      {
        kind: 'pickoffError' as const,
        batting: 'home' as const,
        inning: 1,
        pitcherId: 'ivo-reyes',
        charge: 'throwingError' as const,
        actions: [],
        defense: [{ fielder: 'P' as const, at: { kind: 'position' as const } }],
      },
    ],
  };
  const markup = renderToStaticMarkup(
    createElement(FieldingNotes, {
      team,
      score,
      context: { side: 'away', opponent, result },
    }),
  );
  expect(markup).toContain('Marín (Sato at 2nd base)');
  expect(markup).toContain('Park-Kwan-Ríos');
  expect(markup).toContain('Diallo (1, fielding); Reyes (1, throw)');
});

it('omits unavailable details and avoids assigning plays to an ambiguous fielder', () => {
  const { away: team, home: opponent } = exhibitionFixture;
  const box = createScorecard(exhibitionFixture, 3).boxScore();
  expect(
    renderToStaticMarkup(
      createElement(FieldingNotes, { team, score: { ...box.away, fielding: undefined } }),
    ),
  ).toBe('');
  const score = {
    ...box.away,
    fielding: [
      fielder('jun-park', 'SS', { errors: 1 }),
      fielder('eli-marin', 'SS'),
      fielder('omar-aziz', 'LF', { assists: 1 }),
      fielder('daniel-kwan', '2B'),
    ],
  };
  const result = {
    ...box,
    plays: [
      fieldPlay({
        outcome: 'doublePlay',
        outsRecorded: 2,
        defense: [
          { fielder: 'SS', at: { kind: 'contact' } },
          { fielder: '2B', at: { kind: 'base', base: 2 }, retires: 'lead' },
          { fielder: 'SS', at: { kind: 'base', base: 1 }, retires: 'batter' },
        ],
      }),
    ],
  };
  const markup = renderToStaticMarkup(
    createElement(FieldingNotes, { team, score, context: { side: 'away', opponent, result } }),
  );
  expect(markup).toContain('Aziz 1');
  expect(markup).toContain('Park (1)');
  expect(markup).not.toContain('<dt>DP</dt>');
  expect(markup).not.toContain('fielding)');
});

it('credits a doubled-off runner and an outfield assist through a cutoff', () => {
  const { away: team, home: opponent } = exhibitionFixture;
  const box = createScorecard(exhibitionFixture, 3).boxScore();
  const score = {
    ...box.away,
    fielding: [
      fielder('eli-marin', 'CF', { assists: 1 }),
      fielder('andre-diallo', 'RF', { assists: 1 }),
      fielder('jun-park', 'SS'),
      fielder('daniel-kwan', '2B'),
      fielder('riku-mori', '3B'),
    ],
  };
  const result = {
    ...box,
    plays: [
      fieldPlay({
        outcome: 'flyout',
        outsRecorded: 2,
        defense: [
          { fielder: 'CF', at: { kind: 'contact' }, retires: 'niko-sato' },
          { fielder: '2B', at: { kind: 'base', base: 2 }, retires: 'isaac-vega' },
        ],
      }),
      fieldPlay({
        outcome: 'single',
        defense: [
          { fielder: 'RF', at: { kind: 'contact' } },
          { fielder: 'SS', at: { kind: 'position' } },
          { fielder: '3B', at: { kind: 'base', base: 3 }, retires: 'niko-sato' },
        ],
      }),
    ],
  };
  const markup = renderToStaticMarkup(
    createElement(FieldingNotes, {
      team,
      score,
      context: { side: 'away', opponent, result },
    }),
  );
  expect(markup).toContain('Marín (Vega at 2nd base); Diallo (Sato at 3rd base)');
  expect(markup).toContain('Marín-Kwan');
});
