import { expect, it } from 'vitest';
import { initializeLeague, readDivisions, readSeason } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { createManagedLeague, createManagedTeam } from './clubs.ts';
import { addDraftDivision, previewDraft, publishDraft, readDraft, saveDraft } from './drafts.ts';

it('keeps additions draft-only, supports creating and assigning a club, and publishes atomically', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  db.prepare(
    "UPDATE seasons SET engine=7, scorer_version=3, tuning_profile='standard-v9' WHERE id='continental-1'",
  ).run();
  const oldDivisions = readDivisions(db, 'continental', 'continental-1');
  const initial = readDraft(db, 'continental');
  const added = addDraftDivision(db, 'continental', {
    revision: initial.revision,
    name: 'Central',
  });
  const newId = added.draft.divisions[2].id;
  expect(added.draft.divisions[2]).toMatchObject({ name: 'Central', teams: [] });
  expect(readDivisions(db, 'continental', 'continental-1')).toEqual(oldDivisions);
  expect(db.prepare('SELECT id FROM divisions WHERE id=?').get(newId)).toBeUndefined();
  expect(() =>
    addDraftDivision(db, 'continental', { revision: initial.revision, name: 'Stale' }),
  ).toThrow();
  expect(() =>
    saveDraft(db, 'continental', {
      revision: added.revision,
      draft: { ...added.draft, divisions: added.draft.divisions.slice(0, 2) },
    }),
  ).toThrow('Division removal');
  expect(() => previewDraft(db, 'continental')).toThrow('nonempty');

  const city = added.draft.divisions[0].teams[0].cityId;
  const created = createManagedTeam(db, 'continental', {
    revision: added.revision,
    divisionId: newId,
    cityId: city,
    name: 'New Club',
    abbreviation: 'NWC',
    park: 'New Park',
    primaryColor: '#123456',
    secondaryColor: '#654321',
  });
  const withClub = readDraft(db, 'continental');
  const newAssignment = withClub.draft.divisions[2].teams.find(({ id }) => id === created.id);
  expect(newAssignment?.managerId).toBe(`${created.id}-manager-1`);
  expect(
    db.prepare('SELECT id FROM managers WHERE id=?').get(newAssignment!.managerId!),
  ).toBeTruthy();
  expect(db.prepare('SELECT id FROM divisions WHERE id=?').get(newId)).toBeUndefined();
  const [first, second, third] = withClub.draft.divisions;
  const redistributed = [
    { ...first, teams: first.teams.slice(0, 4) },
    { ...second, teams: second.teams.slice(0, 3) },
    { ...third, teams: [...third.teams, first.teams[4], second.teams[3]] },
  ];
  const saved = saveDraft(db, 'continental', {
    revision: withClub.revision,
    draft: { ...withClub.draft, divisions: redistributed },
  });
  expect(previewDraft(db, 'continental')).toMatchObject({ games: 810, slates: 162 });
  db.prepare(
    "INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES('continental-1','[]',?)",
  ).run(first.teams[0].id);
  const injured = `${first.teams[0].id}-b1`;
  const original = String(db.prepare('SELECT player FROM players WHERE id=?').get(injured)?.player);
  db.prepare("UPDATE players SET player=json_set(player,'$.position','C') WHERE id=?").run(injured);
  expect(() => publishDraft(db, 'continental', saved.revision, null)).toThrow();
  expect(db.prepare('SELECT id FROM divisions WHERE id=?').get(newId)).toBeUndefined();
  expect(db.prepare("SELECT id FROM seasons WHERE id='continental-2'").get()).toBeUndefined();
  db.prepare('UPDATE players SET player=? WHERE id=?').run(original, injured);
  expect(publishDraft(db, 'continental', saved.revision, null)).toEqual({
    season: 2,
    partner: undefined,
  });
  expect(
    db
      .prepare(
        "SELECT manager_id FROM season_managers WHERE season_id='continental-2' AND team_id=?",
      )
      .get(created.id)?.manager_id,
  ).toBe(`${created.id}-manager-1`);
  const published = readDivisions(db, 'continental', 'continental-2');
  expect(published.map(({ teams }) => teams.length)).toEqual([4, 3, 3]);
  expect(published[2]).toMatchObject({ id: newId, name: 'Central' });
  const identity = (divisions: typeof oldDivisions) =>
    divisions.map(({ id, name, teams }) => ({ id, name, teams: teams.map(({ id }) => id) }));
  expect(identity(readDivisions(db, 'continental', 'continental-1'))).toEqual(
    identity(oldDivisions),
  );
  expect(JSON.parse(readSeason(db, 'continental')!.rules)).toMatchObject({
    playoffSeeding: 'wins',
    disengagementLimit: 2,
  });
  expect(
    db.prepare('SELECT engine, scorer_version, tuning_profile FROM seasons ORDER BY number').all(),
  ).toEqual([
    { engine: 7, scorer_version: 3, tuning_profile: 'standard-v9' },
    {
      engine: currentSeasonEngine.engine,
      scorer_version: currentSeasonEngine.scorerVersion,
      tuning_profile: currentSeasonEngine.tuningProfile,
    },
  ]);
  expect(
    db.prepare("SELECT count(*) AS n FROM scheduled_games WHERE season_id='continental-2'").get()
      ?.n,
  ).toBe(810);
  expect(db.prepare('SELECT division_id AS id FROM teams WHERE id=?').get(created.id)?.id).toBe(
    newId,
  );
});

it('generates varied club styles and jersey styles for a new league', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const league = createManagedLeague(db, {
    template: 'continental',
    seed: 912,
    name: 'Generated League',
  });
  const teams = db
    .prepare(
      'SELECT t.style,t.jersey_style FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id=?',
    )
    .all(league.id);
  expect(new Set(teams.map(({ style }) => style)).size).toBeGreaterThan(1);
  expect(new Set(teams.map(({ jersey_style }) => jersey_style)).size).toBeGreaterThan(1);
});

it('rejects invalid division counts, duplicates and unsupported interleague formats', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 82, preset: 'short' });
  const one = readDraft(db, 'continental');
  const two = addDraftDivision(db, 'continental', { revision: one.revision, name: 'Third' });
  const three = addDraftDivision(db, 'continental', { revision: two.revision, name: 'Fourth' });
  expect(() =>
    addDraftDivision(db, 'continental', { revision: three.revision, name: 'Fifth' }),
  ).toThrow('four divisions');
  expect(() =>
    saveDraft(db, 'continental', {
      revision: three.revision,
      draft: { ...three.draft, divisions: [three.draft.divisions[0], three.draft.divisions[0]] },
    }),
  ).toThrow();
});

it('keeps expanded divisions out of the legacy interleague format', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 83, preset: 'full' });
  initializeLeague(db, { seed: 84, preset: 'full', league: 'coastal' });
  const original = readDraft(db, 'continental');
  const added = addDraftDivision(db, 'continental', {
    revision: original.revision,
    name: 'Central',
  });
  const [first, second, third] = added.draft.divisions;
  const firstDraft = saveDraft(db, 'continental', {
    revision: added.revision,
    draft: {
      ...added.draft,
      partner: 'coastal',
      divisions: [
        { ...first, teams: first.teams.slice(0, 4) },
        { ...second, teams: second.teams.slice(0, 3) },
        { ...third, teams: [first.teams[4], ...second.teams.slice(3)] },
      ],
    },
  });
  const partner = readDraft(db, 'coastal');
  saveDraft(db, 'coastal', {
    revision: partner.revision,
    draft: { ...partner.draft, partner: 'continental' },
  });
  expect(() => previewDraft(db, 'continental')).toThrow('Pair mutually');
  expect(readDraft(db, 'continental').revision).toBe(firstDraft.revision);
});

it('stages a team manager through the team editor and keeps published assignments unchanged', async () => {
  const { managedTeam, saveManagedTeam } = await import('./clubs.ts');
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const team = managedTeam(db, 'north-1');
  const managerId = team.managerOptions![0].id;
  const before = db.prepare('SELECT * FROM season_managers ORDER BY season_id,team_id').all();
  const draft = readDraft(db, team.leagueId);
  saveManagedTeam(db, team.id, { ...team, draftRevision: draft.revision, managerId });
  const changed = readDraft(db, team.leagueId);
  expect(
    changed.draft.divisions
      .flatMap((division) => division.teams)
      .find((club) => club.id === team.id)?.managerId,
  ).toBe(managerId);
  expect(db.prepare('SELECT * FROM season_managers ORDER BY season_id,team_id').all()).toEqual(
    before,
  );
  expect(() =>
    saveManagedTeam(db, team.id, {
      ...managedTeam(db, team.id),
      draftRevision: draft.revision,
      managerId: '',
    }),
  ).toThrow('changed');
});
