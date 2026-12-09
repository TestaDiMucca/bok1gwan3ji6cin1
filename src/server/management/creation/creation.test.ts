import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/storage/database';
import { initializeLeague } from '#server/league/repository';
import { draftPlayer } from '#server/management/players/player-directory';
import { associatePlayer } from '#server/players/memberships';
import { readReadiness } from '#server/players/readiness/repository';
import { randomFor } from '#helpers/generation/selection';
import { readDraft, previewDraft, publishDraft } from '#server/management/leagues/drafts';
import { previewCreation, previewTeam } from './generation.ts';
import { storeCreation, readCreation, listCreations, deleteCreation } from './repository.ts';
import { completeCreation } from './completion.ts';
import {
  stageArtwork,
  cleanupArtwork,
  saveUploadSettings,
} from '#server/management/artwork/artwork';

function fixture() {
  const db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  db.exec("UPDATE world_cities SET host_override='topLevel'");
  return db;
}
const counts = (db: ReturnType<typeof fixture>) =>
  Object.fromEntries(
    ['leagues', 'teams', 'players', 'player_memberships', 'seasons', 'world_cities'].map(
      (table) => [table, db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n],
    ),
  );
it('previews deterministically, saves incomplete setups and resumes without allocating identities or claims', () => {
  using db = fixture();
  const before = counts(db);
  const preview = previewCreation(db, {
    id: 'staged',
    seed: 91,
    template: 'continental',
    name: 'Staged League',
    classification: 'moon',
  });
  expect(
    previewCreation(db, {
      id: 'staged',
      seed: 91,
      template: 'continental',
      name: 'Staged League',
      classification: 'moon',
    }),
  ).toEqual(preview);
  const first = preview.teams[0];
  expect(previewTeam(db, preview, first)).toEqual(first);
  const changed = previewTeam(db, preview, { ...first, generation: 1 });
  expect(changed.players).not.toEqual(first.players);
  expect(preview.teams[1]).toEqual(
    previewCreation(db, {
      id: 'staged',
      seed: 91,
      template: 'continental',
      name: 'Staged League',
      classification: 'moon',
    }).teams[1],
  );
  const incomplete = { ...preview, name: '', teams: [{ ...first, name: '', cityId: '' }] };
  const saved = storeCreation(db, 'draft-1', 0, incomplete, 1);
  expect(readCreation(db, saved.id)).toEqual(saved);
  expect(listCreations(db)).toMatchObject([{ id: 'draft-1', name: '', teamCount: 1 }]);
  expect(() => storeCreation(db, saved.id, 0, incomplete)).toThrow('changed');
  expect(counts(db)).toEqual(before);
  deleteCreation(db, saved.id, saved.revision);
  expect(listCreations(db)).toEqual([]);
});
it('completes atomically with new permanent IDs and stable generated potential, then uses normal calendar publication', () => {
  using db = fixture();
  const config = previewCreation(db, {
    id: 'staged',
    seed: 91,
    template: 'continental',
    name: 'Completed League',
    classification: 'moon',
  });
  const saved = storeCreation(db, 'complete-1', 0, {
    ...config,
    season: { ...config.season, preset: 'short' },
  });
  const league = completeCreation(db, saved.id, {
    revision: saved.revision,
    configuration: saved.configuration,
  });
  expect(league.season).toBeNull();
  expect(db.prepare('SELECT count(*) AS n FROM seasons WHERE league_id=?').get(league.id)?.n).toBe(
    0,
  );
  const first = saved.configuration.teams[0].players[0];
  if (first.kind !== 'generated') throw new Error('Expected generated person');
  const permanent = db
    .prepare(
      `SELECT p.id,p.player FROM players p JOIN player_memberships m ON m.player_id=p.id JOIN teams t ON t.id=m.team_id JOIN divisions d ON d.id=t.division_id WHERE d.league_id=? AND p.player ->> '$.name'=? LIMIT 1`,
    )
    .get(league.id, String(first.profile.name))!;
  expect(permanent.id).not.toBe(first.key);
  const profile = JSON.parse(String(permanent.player));
  expect(profile.battingProfile).toEqual(first.profile.battingProfile);
  expect(readReadiness(db, String(permanent.id))).toMatchObject({
    readiness: -0.4,
    peak: -0.4,
    potential: randomFor(0, `readiness/potential/${first.key}`)() ** 2,
  });
  expect(
    completeCreation(db, saved.id, { revision: saved.revision, configuration: saved.configuration })
      .id,
  ).toBe(league.id);
  expect(listCreations(db)).toEqual([]);
  const draft = readDraft(db, league.id);
  expect(previewDraft(db, league.id).ready).toBe(true);
  publishDraft(db, league.id, draft.revision, null);
  expect(
    db.prepare('SELECT schedule_published FROM seasons WHERE league_id=?').get(league.id)
      ?.schedule_published,
  ).toBe(1);
});
it('keeps failed setup and selected people intact after a signing race or invalid later roster', () => {
  using db = fixture();
  const config = previewCreation(db, {
    id: 'staged',
    seed: 91,
    template: 'continental',
    name: 'Claim Race',
  });
  const person = draftPlayer(db, { role: 'batter' });
  const selected = {
    kind: 'existing',
    key: 'selected',
    playerId: person.id,
    revision: person.revision,
    role: person.role,
    slot: 10,
    name: String(person.profile.name),
  } as const;
  const setup = {
    ...config,
    teams: config.teams.map((team, index) =>
      index === 0
        ? {
            ...team,
            players: [
              ...team.players.filter((player) => player.role !== 'batter' || player.slot !== 10),
              selected,
            ],
          }
        : team,
    ),
  };
  const saved = storeCreation(db, 'race', 0, setup);
  associatePlayer(db, person.id, 'north-1', 14);
  const before = counts(db);
  expect(() =>
    completeCreation(db, saved.id, { revision: saved.revision, configuration: setup }),
  ).toThrow('Unsigned');
  expect(counts(db)).toEqual(before);
  expect(readCreation(db, saved.id)).toEqual(saved);
  const invalid = {
    ...config,
    teams: config.teams.map((team, index) => (index === 3 ? { ...team, players: [] } : team)),
  };
  expect(() => completeCreation(db, 'bad', { revision: 0, configuration: invalid })).toThrow(
    'nine starters',
  );
  expect(counts(db)).toEqual(before);
  expect(() => readCreation(db, 'bad')).toThrow('not found');
});

it.each([2, 3, 4])(
  'retains supported %i-division formats through ordinary calendar preview',
  (count) => {
    using db = fixture();
    const base = previewCreation(db, {
      id: 'format',
      seed: 91,
      template: 'continental',
      name: 'Custom Format',
    });
    const divisions = Array.from({ length: count }, (_, i) => ({
      id: `d${i}`,
      name: `Division ${i + 1}`,
    }));
    const config = {
      ...base,
      divisions,
      teams: base.teams
        .slice(0, count === 3 ? 6 : 4)
        .map((team, i) => ({ ...team, divisionId: divisions[i % count].id })),
      season: { ...base.season, preset: 'short' as const },
    };
    const league = completeCreation(db, 'format', { revision: 0, configuration: config });
    expect(readDraft(db, league.id).draft.divisions).toHaveLength(count);
    expect(previewDraft(db, league.id).ready).toBe(true);
  },
);

it('rechecks source revisions and preserves a selected world identity on successful completion', () => {
  using db = fixture();
  const base = previewCreation(db, {
    id: 'sources',
    seed: 91,
    template: 'continental',
    name: 'Source Checks',
  });
  const person = draftPlayer(db, { role: 'batter' });
  const readiness = readReadiness(db, person.id);
  const selected = {
    kind: 'existing',
    key: 'chosen',
    playerId: person.id,
    revision: person.revision,
    role: person.role,
    slot: 10,
    name: String(person.profile.name),
  } as const;
  const config = {
    ...base,
    teams: base.teams.map((team, i) =>
      i === 0
        ? {
            ...team,
            players: [
              ...team.players.filter((player) => player.role !== 'batter' || player.slot !== 10),
              selected,
            ],
          }
        : team,
    ),
  };
  const before = counts(db);
  expect(() =>
    completeCreation(db, 'sources', {
      revision: 0,
      configuration: { ...config, worldRevision: config.worldRevision + 1 },
    }),
  ).toThrow('World settings changed');
  const stale = {
    ...config,
    teams: config.teams.map((team, i) =>
      i === 0 ? { ...team, cityRevision: team.cityRevision! + 1 } : team,
    ),
  };
  expect(() => completeCreation(db, 'sources', { revision: 0, configuration: stale })).toThrow(
    'host city',
  );
  expect(counts(db)).toEqual(before);
  completeCreation(db, 'sources', { revision: 0, configuration: config });
  expect(readReadiness(db, person.id)).toEqual(readiness);
  expect(
    JSON.parse(String(db.prepare('SELECT player FROM players WHERE id=?').get(person.id)?.player)),
  ).toEqual(person.profile);
  expect(
    db
      .prepare(
        'SELECT count(*) AS n FROM player_memberships WHERE player_id=? AND ended_at IS NULL',
      )
      .get(person.id)?.n,
  ).toBe(1);
});

it('creates compatible partners atomically and rejects a changed partner draft', () => {
  using db = fixture();
  const first = previewCreation(db, {
    id: 'first',
    seed: 91,
    template: 'continental',
    name: 'First League',
  });
  const league = completeCreation(db, 'first', { revision: 0, configuration: first });
  const source = readDraft(db, league.id);
  const partner = previewCreation(db, {
    id: 'second',
    seed: 93,
    template: 'coastal',
    name: 'Second League',
    partnerLeagueId: league.id,
    partnerRevision: source.revision,
  });
  const before = counts(db);
  const changed = { ...partner, partnerRevision: source.revision + 1 };
  expect(() => completeCreation(db, 'second', { revision: 0, configuration: changed })).toThrow(
    'partner draft changed',
  );
  expect(counts(db)).toEqual(before);
  const second = completeCreation(db, 'second', { revision: 0, configuration: partner });
  expect(readDraft(db, league.id).draft.partner).toBe(second.id);
  expect(readDraft(db, second.id).draft.partner).toBe(league.id);
  expect(previewDraft(db, second.id).ready).toBe(true);
});

it('keeps saved setup artwork through cleanup and releases it after explicit draft deletion', () => {
  using db = fixture();
  const logo = stageArtwork(db, {
    kind: 'logo',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#369"/></svg>',
  }).id;
  const config = previewCreation(db, { id: 'art', template: 'empty', name: 'Draft Artwork' });
  const saved = storeCreation(db, 'art', 0, { ...config, logoId: logo });
  saveUploadSettings(db, { quotaBytes: 2_000_000, cleanupEnabled: true });
  cleanupArtwork(db, 0);
  cleanupArtwork(db, 86_400_000);
  expect(db.prepare('SELECT id FROM artwork WHERE id=?').get(logo)?.id).toBe(logo);
  deleteCreation(db, saved.id, saved.revision);
  cleanupArtwork(db, 172_800_000);
  cleanupArtwork(db, 259_200_000);
  expect(db.prepare('SELECT id FROM artwork WHERE id=?').get(logo)).toBeUndefined();
});
