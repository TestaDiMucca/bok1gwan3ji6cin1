import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { createMarketDecisionObserver, createMarketTraceStore } from './diagnostics.ts';

it('caps optional decision traces by rows and bytes and records truncation', () => {
  const rowDb = openLeagueDatabase();
  const byteDb = openLeagueDatabase();
  try {
    createMarketTraceStore(rowDb, 'row-limit');
    const rowLimited = createMarketDecisionObserver(rowDb, {
      runId: 'row-limit',
      maxRows: 1,
      maxBytes: 100,
    });
    rowLimited({
      tickId: 1,
      teamId: 'north-1',
      playerId: 'p1',
      stage: 'evaluation',
      outcome: 'kept',
    });
    rowLimited({
      tickId: 1,
      teamId: 'north-1',
      playerId: 'p2',
      stage: 'evaluation',
      outcome: 'kept',
    });
    expect(
      rowDb
        .prepare('SELECT row_count,truncated FROM simulator_trace_meta WHERE run_id=?')
        .get('row-limit'),
    ).toMatchObject({ row_count: 1, truncated: 1 });

    createMarketTraceStore(byteDb, 'byte-limit');
    const byteLimited = createMarketDecisionObserver(byteDb, {
      runId: 'byte-limit',
      maxRows: 5,
      maxBytes: 2,
    });
    byteLimited({
      tickId: 1,
      teamId: 'north-1',
      playerId: 'p1',
      stage: 'evaluation',
      outcome: 'kept',
      details: { tooLarge: true },
    });
    expect(
      byteDb
        .prepare('SELECT row_count,truncated FROM simulator_trace_meta WHERE run_id=?')
        .get('byte-limit'),
    ).toMatchObject({ row_count: 0, truncated: 1 });
  } finally {
    rowDb.close();
    byteDb.close();
  }
});
