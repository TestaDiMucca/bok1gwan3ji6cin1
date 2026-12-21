import { expect, it } from 'vitest';
import { initializeLeague, initializeInterleague } from '#server/baseball/league/repository';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { readDraft, writeDraft } from '#server/application/management/leagues/drafts';
import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';
import { previewSelectedPublication, checkPublicationPreview } from './preview.ts';
import { publicationOptions } from './options.ts';
import { retractSeason } from './retraction.ts';
import { applyPublicationWrite, readPublication } from './requests.ts';
import { previewCreation } from '#server/application/management/creation/generation';
import { completeCreation } from '#server/application/management/creation/completion';

const now = Date.parse('2026-12-09T12:00:00Z');
it.each(['monthly', 'real-time'] as const)(
  'previews the selected %s period without writes, then confirms exactly that calendar',
  (mode) => {
    using db = openLeagueDatabase();
    initializeLeague(db, {
      seed: 71,
      preset: 'short',
      mode,
      openingDate: mode === 'monthly' ? '2027-01' : '2027-04-15',
    });
    db.exec(
      "UPDATE world_cities SET host_override='topLevel'; UPDATE player_contracts SET seasons=5",
    );
    retractSeason(db, 'continental', 'continental-1', now);
    const before = db.prepare('SELECT * FROM league_drafts').all();
    const current = previewSelectedPublication(db, 'continental', now, 'current');
    const next = previewSelectedPublication(db, 'continental', now, 'next');
    expect(current.openingDate).toBe(mode === 'monthly' ? '2026-12' : '2026-04-15');
    expect(next.openingDate).toBe(mode === 'monthly' ? '2027-01' : '2027-04-15');
    expect(db.prepare('SELECT * FROM league_drafts').all()).toEqual(before);
    expect(db.prepare('SELECT * FROM seasons').all()).toEqual([]);
    expect(db.prepare('SELECT * FROM season_publication_requests').all()).toEqual([]);
    inTransaction(db, () =>
      applyPublicationWrite(db, {
        kind: 'request',
        id: 'previewed',
        leagueId: 'continental',
        revision: next.revision,
        partnerRevision: next.partnerRevision,
        period: 'next',
        previewKey: next.previewKey,
        actor: 'tester',
        now,
      }),
    );
    expect(readPublication(db, 'continental')).toMatchObject({
      state: 'published',
      resolvedOpeningDate: next.openingDate,
    });
    const rows = db
      .prepare('SELECT slate,scheduled_at AS time FROM scheduled_games ORDER BY slate,id LIMIT 10')
      .all();
    expect(rows.map((row) => row.time)).toEqual(next.preview.map((game) => game.scheduledAt));
  },
);

it('previews and publishes a four-club monthly Quarter calendar using weekly dates', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  db.exec("UPDATE world_cities SET host_override='topLevel'");
  const creation = previewCreation(db, {
    id: 'quarter-monthly',
    seed: 91,
    template: 'isles',
    name: 'Quarter Isles',
    classification: 'moon',
  });
  const configuration = {
    ...creation,
    season: { ...creation.season, preset: 'quarter' as const, mode: 'monthly' as const },
  };
  const league = completeCreation(db, 'quarter-monthly', { revision: 0, configuration });
  const options = publicationOptions(db, league.id, now);
  expect(options.choices.map(({ openingDate }) => openingDate)).toEqual([
    expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
  ]);
  const preview = previewSelectedPublication(db, league.id, now, 'next');
  expect(preview).toMatchObject({ games: 80, slates: 40 });
  expect(preview.openingDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  inTransaction(db, () =>
    applyPublicationWrite(db, {
      kind: 'request',
      id: 'quarter-monthly-preview',
      leagueId: league.id,
      revision: preview.revision,
      partnerRevision: preview.partnerRevision,
      period: 'next',
      previewKey: preview.previewKey,
      actor: 'tester',
      now,
    }),
  );
  expect(readPublication(db, league.id)).toMatchObject({
    state: 'published',
    resolvedOpeningDate: preview.openingDate,
  });
  expect(db.prepare('SELECT preset FROM seasons WHERE league_id=?').get(league.id)?.preset).toBe(
    'full',
  );
  expect(
    db.prepare('SELECT preset_override FROM seasons WHERE league_id=?').get(league.id)
      ?.preset_override,
  ).toBe('quarter');
});

it('uses both paired season bounds and rejects changed revisions, source calendars, and periods', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, { seed: 21, preset: 'full', mode: 'monthly', openingDate: '2027-01' });
  db.prepare("UPDATE seasons SET opening_date='2027-02' WHERE league_id='coastal'").run();
  const preview = previewSelectedPublication(db, 'continental', now, 'next');
  expect(preview.requestedOpeningDate).toBe('2027-01');
  expect(preview.openingDate).toBe('2027-03');
  expect(() =>
    checkPublicationPreview(db, 'continental', now, 'next', preview.previewKey),
  ).not.toThrow();
  expect(() =>
    checkPublicationPreview(
      db,
      'continental',
      Date.parse('2027-01-01T12:00:00Z'),
      'next',
      preview.previewKey,
    ),
  ).toThrow('calendar changed');
  db.prepare("UPDATE seasons SET opening_date='2027-03' WHERE league_id='coastal'").run();
  expect(() => checkPublicationPreview(db, 'continental', now, 'next', preview.previewKey)).toThrow(
    'calendar changed',
  );
  db.prepare("UPDATE seasons SET opening_date='2027-02' WHERE league_id='coastal'").run();
  const partner = readDraft(db, 'coastal');
  writeDraft(db, 'coastal', partner.revision, partner.draft);
  expect(() => checkPublicationPreview(db, 'continental', now, 'next', preview.previewKey)).toThrow(
    'calendar changed',
  );
});

it('reports the earliest recorded pending game across a paired group', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, {
    seed: 21,
    preset: 'full',
    mode: 'monthly',
    openingDate: '2027-01',
    calendarTimeZone: hostTimeZone(),
  });
  db.prepare(
    "UPDATE scheduled_games SET scheduled_at=10 WHERE season_id='coastal-1' AND id=(SELECT min(id) FROM scheduled_games WHERE season_id='coastal-1')",
  ).run();
  expect(publicationOptions(db, 'continental', now).nextGame?.scheduledAt).toBe(10);
  expect(publicationOptions(db, 'coastal', now).nextGame?.scheduledAt).toBe(10);
});

it('matches paired league preview times with the games that are published', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, {
    seed: 21,
    preset: 'full',
    mode: 'monthly',
    openingDate: '2027-01',
    calendarTimeZone: 'UTC',
  });
  db.exec(
    "UPDATE world_cities SET host_override='topLevel'; UPDATE player_contracts SET seasons=5",
  );
  retractSeason(db, 'continental', 'continental-1', now);
  const preview = previewSelectedPublication(db, 'continental', now, 'next');
  inTransaction(db, () =>
    applyPublicationWrite(db, {
      kind: 'request',
      id: 'paired-preview',
      leagueId: 'continental',
      revision: preview.revision,
      partnerRevision: preview.partnerRevision,
      period: 'next',
      previewKey: preview.previewKey,
      actor: 'tester',
      now,
    }),
  );
  const games = db
    .prepare(
      `SELECT g.slate,away.name AS away,home.name AS home,g.scheduled_at AS time
    FROM scheduled_games g JOIN teams away ON away.id=g.away_team_id JOIN teams home ON home.id=g.home_team_id`,
    )
    .all();
  for (const expected of preview.preview) {
    const game = games.find(
      (row) =>
        row.slate === expected.slate && row.away === expected.away && row.home === expected.home,
    );
    expect(game?.time).toBe(expected.scheduledAt);
  }
});
