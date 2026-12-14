import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type {
  OffseasonSimulatorClub,
  OffseasonSimulatorRun,
  OffseasonSimulatorTimelineEvent,
} from '#models/offseason-simulator';
import { CompletionSummary } from './completion-summary.tsx';

const teams: OffseasonSimulatorClub[] = [
  {
    id: 'sun-club',
    name: 'Sun Club',
    classification: 'sun',
    initialRosterSize: 25,
    fixedRosterCount: 23,
    batters: 12,
    pitchers: 8,
    batterNeed: 0,
    pitcherNeed: 1,
    annualBudget: 100,
    commitments: 80,
    quirks: [],
  },
  {
    id: 'earth-club',
    name: 'Earth Club',
    classification: 'earth',
    initialRosterSize: 25,
    fixedRosterCount: 22,
    batters: 13,
    pitchers: 9,
    batterNeed: 0,
    pitcherNeed: 0,
    annualBudget: 100,
    commitments: 75,
    quirks: [],
  },
];

const timeline: OffseasonSimulatorTimelineEvent[] = [
  {
    id: 'promotion',
    occurredAt: 3,
    kind: 'promotion',
    team: { id: 'sun-club', name: 'Sun Club' },
  },
  {
    id: 'signing',
    occurredAt: 2,
    kind: 'signing',
    player: { id: 'player-1', name: 'Mina Okada' },
    team: { id: 'sun-club', name: 'Sun Club' },
  },
  {
    id: 'signing-2',
    occurredAt: 2,
    kind: 'signing',
    player: { id: 'player-5', name: 'Second Signing' },
    team: { id: 'sun-club', name: 'Sun Club' },
  },
  {
    id: 'renewal',
    occurredAt: 2,
    kind: 'renewal',
    player: { id: 'player-3', name: 'Renewed Player' },
    team: { id: 'sun-club', name: 'Sun Club' },
  },
  {
    id: 'callup',
    occurredAt: 2,
    kind: 'callup',
    player: { id: 'player-4', name: 'Farm Player' },
    team: { id: 'sun-club', name: 'Sun Club' },
  },
  {
    id: 'relegation',
    occurredAt: 1,
    kind: 'relegation',
    team: { id: 'earth-club', name: 'Earth Club' },
  },
  {
    id: 'bid',
    occurredAt: 0,
    kind: 'bid',
    player: { id: 'player-2', name: 'Uncommitted Player' },
    team: { id: 'earth-club', name: 'Earth Club' },
  },
];

function renderSummary(events: readonly OffseasonSimulatorTimelineEvent[]) {
  const run: OffseasonSimulatorRun = {
    id: 'run-1',
    seed: 71,
    poolSize: 2,
    fixedRosterPercentage: 90,
    scenario: 'neutral',
    mode: 'run',
    status: 'complete',
    phase: 'published',
    round: 3,
    blockedReason: null,
    traceEnabled: false,
    traceRows: 0,
    traceTruncated: false,
    unsignedPool: 0,
    clubs: teams,
    decisions: [],
    timeline: events,
    spectatorPreview: { progress: null, transactions: [] },
  };
  return renderToStaticMarkup(<CompletionSummary run={run} />);
}

it('summarizes teams and committed moves with tier direction indicators', () => {
  const markup = renderSummary(timeline);

  expect(markup).toContain('Sun Club');
  expect(markup).toContain('Sun tier');
  expect(markup).toContain('Earth tier');
  expect(markup).toContain('Promoted to a higher league tier');
  expect(markup).toContain('Moved down to a lower league tier');
  expect(markup).toContain('Mina Okada');
  expect(markup).toContain('Signings 2 · Trades 0 · Promotions 1 · Renewals 1');
  expect(markup).toContain('Sun Club · Signed (2)');
  expect(markup).toContain('Second Signing');
  expect(markup).toContain('<details');
  expect(markup).toContain('role="group"');
  expect(markup).toContain('Decision factors for Sun Club');
  expect(markup).not.toContain('Uncommitted Player');
  expect(markup).toContain('6 moves');
});

it('shows the current tier label without a direction when no tier move is recorded', () => {
  const markup = renderSummary(timeline.filter(({ kind }) => kind === 'bid'));

  expect(markup).toContain('Sun tier');
  expect(markup).not.toContain('Promoted to a higher league tier');
  expect(markup).not.toContain('Moved down to a lower league tier');
  expect(markup).toContain('No offseason moves were recorded.');
});
