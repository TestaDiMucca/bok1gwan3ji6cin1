import { expect, it } from 'vitest';
import { initializeLeague, readSeason } from '#server/league/repository';
import { openLeagueDatabase } from '#server/storage/database';
import { publishDraft, readDraft, saveDraft } from '#server/management/leagues/drafts';
import { readManagerProfile } from './profile.ts';
import { clubManagerOptions, readSeasonManager } from './assignments.ts';

it('offers world managers across leagues and preserves past assignments when another club appoints one', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 31, preset: 'short' });
  initializeLeague(db, { seed: 32, preset: 'short', league: 'coastal' });
  const source = readSeason(db)!;
  const target = readSeason(db, 'coastal')!;
  const sourceClub = String(
    db.prepare('SELECT team_id FROM season_clubs WHERE season_id=? LIMIT 1').get(source.id)!
      .team_id,
  );
  const targetClub = String(
    db.prepare('SELECT team_id FROM season_clubs WHERE season_id=? LIMIT 1').get(target.id)!
      .team_id,
  );
  const manager = readSeasonManager(db, source.id, sourceClub)!;
  expect(clubManagerOptions(db, targetClub).some(({ id }) => id === manager.id)).toBe(false);
  db.prepare('INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES(?,?,?)').run(
    source.id,
    '[]',
    sourceClub,
  );
  db.prepare('INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES(?,?,?)').run(
    target.id,
    '[]',
    targetClub,
  );
  expect(clubManagerOptions(db, targetClub).some(({ id }) => id === manager.id)).toBe(true);
  const draft = readDraft(db, 'coastal');
  const saved = saveDraft(db, 'coastal', {
    revision: draft.revision,
    draft: {
      ...draft.draft,
      divisions: draft.draft.divisions.map((division) => ({
        ...division,
        teams: division.teams.map((team) =>
          team.id === targetClub ? { ...team, managerId: manager.id } : team,
        ),
      })),
    },
  });
  expect(publishDraft(db, 'coastal', saved.revision, undefined).season).toBe(2);
  expect(readSeasonManager(db, source.id, sourceClub)?.id).toBe(manager.id);
  const current = readSeason(db, 'coastal')!;
  expect(readSeasonManager(db, current.id, targetClub)?.id).toBe(manager.id);
  const profile = readManagerProfile(db, manager.id)!;
  expect(profile.assignments.map(({ clubId }) => clubId)).toEqual(
    expect.arrayContaining([sourceClub, targetClub]),
  );
  expect(profile.team?.id).toBe(targetClub);
  expect(profile.league?.id).toBe('coastal');
  expect(clubManagerOptions(db, sourceClub).some(({ id }) => id === manager.id)).toBe(false);
  expect(() =>
    db
      .prepare('UPDATE season_managers SET manager_id=? WHERE season_id=? AND team_id=?')
      .run(`${sourceClub}-manager-2`, source.id, sourceClub),
  ).toThrow('Published manager assignments');
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
