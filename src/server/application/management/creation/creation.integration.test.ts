import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { draftPlayer } from '#server/application/management/players/player-directory';
import { unsignedBatter } from '#server/baseball/offseason/market/tests/market-fixture';
import {
  createManagedLeague,
  createManagedTeam,
} from '#server/application/management/leagues/clubs';
import { associatePlayer } from '#server/baseball/players/memberships';
import { readReadiness } from '#server/baseball/players/readiness/repository';
import { randomFor } from '#helpers/generation/selection';
import {
  readDraft,
  previewDraft,
  publishDraft,
  saveDraft,
} from '#server/application/management/leagues/drafts';
import {
  creationOptions,
  previewCreation,
  previewTeam,
  regenerateCreationClub,
} from './generation.ts';
import { storeCreation, readCreation, listCreations, deleteCreation } from './repository.ts';
import { completeCreation } from './completion.ts';
import { complete as completeSeason } from '#server/baseball/offseason/market/tests/market-fixture';
import {
  stageArtwork,
  cleanupArtwork,
  saveUploadSettings,
} from '#server/application/management/artwork/artwork';

function fixture() {
  const db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  db.exec("UPDATE world_cities SET host_override='topLevel'");
  return db;
}

it('regenerates the entire staged club without modifying other clubs or world records', () => {
  using db = fixture();
  const config = previewCreation(db, {
    id: 'club-reroll',
    seed: 91,
    template: 'continental',
    name: 'Draft League',
    classification: 'moon',
  });
  const team = {
    ...config.teams[0],
    motto: 'Old motto',
    managerId: 'previous-manager',
    logoId: 'previous-logo',
  };
  const before = counts(db);
  const replacement = regenerateCreationClub(db, config, team);
  expect(replacement).toMatchObject({
    id: team.id,
    divisionId: team.divisionId,
    generation: team.generation + 1,
    motto: '',
    logoId: null,
  });
  expect(replacement.managerId).toBeUndefined();
  expect(replacement.players).not.toEqual(team.players);
  expect(replacement.cityId).not.toBe(team.cityId);
  expect(regenerateCreationClub(db, config, team)).toEqual(replacement);
  const others = config.teams.filter(({ id }) => id !== team.id);
  const used = new Set(
    others.flatMap(({ players }) =>
      players.flatMap((player) => (player.kind === 'existing' ? [player.playerId] : [])),
    ),
  );
  expect(
    replacement.players.every((player) => player.kind !== 'existing' || !used.has(player.playerId)),
  ).toBe(true);
  expect(counts(db)).toEqual(before);
});

it('previews a mixed roster without claims and rejects a competing draft after publication', () => {
  using db = fixture();
  const catcher = unsignedBatter(db, 'Setup');
  db.prepare(
    "UPDATE players SET player=json_remove(json_set(player,'$.position','C'),'$.trainedPositions') WHERE id=?",
  ).run(catcher);
  const pitcher = draftPlayer(db, { role: 'pitcher', firstName: 'Pool', lastName: 'Pitcher' }).id;
  const request = { seed: 91, template: 'continental', classification: 'moon' };
  const first = previewCreation(db, { ...request, id: 'pool-first' });
  const second = previewCreation(db, { ...request, id: 'pool-second' });
  const selected = first.teams.flatMap((team) => team.players).filter((p) => p.kind === 'existing');
  expect(selected.map((p) => p.playerId).sort()).toEqual([catcher, pitcher].sort());
  expect(new Set(selected.map((p) => p.playerId)).size).toBe(2);
  expect(
    db
      .prepare('SELECT 1 FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(catcher),
  ).toBeUndefined();
  completeCreation(db, 'pool-first', { revision: 0, configuration: first });
  expect(() => completeCreation(db, 'pool-second', { revision: 0, configuration: second })).toThrow(
    'no longer available',
  );
});

it('uses the same unsigned pool for immediate template creation', () => {
  using db = fixture();
  const pitcher = draftPlayer(db, { role: 'pitcher', firstName: 'Template', lastName: 'Pool' }).id;
  const league = createManagedLeague(db, {
    template: 'continental',
    seed: 92,
    name: 'Pool League',
  });
  expect(
    db
      .prepare(
        `SELECT c.team_id FROM player_contracts c JOIN teams t ON t.id=c.team_id
    JOIN divisions d ON d.id=t.division_id WHERE c.player_id=? AND c.status='active' AND d.league_id=?`,
      )
      .get(pitcher, league.id),
  ).toBeTruthy();
  expect(
    db
      .prepare(
        'SELECT count(*) AS n FROM player_memberships WHERE player_id=? AND ended_at IS NULL',
      )
      .get(pitcher)?.n,
  ).toBe(1);
});
const counts = (db: ReturnType<typeof fixture>) =>
  Object.fromEntries(
    ['leagues', 'teams', 'players', 'player_memberships', 'seasons', 'world_cities'].map(
      (table) => [table, db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n],
    ),
  );
it.each(['es', 'yue'])('previews and completes a grouped %s locale', (locale) => {
  using db = fixture();
  const input = {
    id: `group-${locale}`,
    seed: 91,
    locale,
    template: 'continental',
    name: 'Grouped League',
    classification: 'moon',
  };
  const preview = previewCreation(db, input);
  expect(preview.locale).toBe(locale);
  expect(previewCreation(db, input)).toEqual(preview);
  expect(previewTeam(db, preview, preview.teams[0])).toEqual(preview.teams[0]);
  const teams = preview.teams.map((team) => {
    const seen = new Set<unknown>();
    return {
      ...team,
      players: team.players.map((player) => {
        if (player.kind !== 'generated' || player.role !== 'batter' || player.slot > 9)
          return player;
        const position = player.profile.position;
        if (seen.has(position))
          return { ...player, profile: { ...player.profile, position: 'DH' } };
        seen.add(position);
        return player;
      }),
    };
  });
  const saved = storeCreation(db, input.id, 0, { ...preview, teams });
  expect(readCreation(db, input.id)?.configuration.locale).toBe(locale);
  expect(completeCreation(db, input.id, saved)).toMatchObject({ name: input.name });
});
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
  expect(new Set(preview.teams.map(({ style }) => style)).size).toBeGreaterThan(1);
  expect(new Set(preview.teams.map(({ jerseyStyle }) => jerseyStyle)).size).toBeGreaterThan(1);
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
  expect(listCreations(db)).toMatchObject([
    { id: 'draft-1', name: '', teamCount: 1, classification: 'moon' },
  ]);
  expect(() => storeCreation(db, saved.id, 0, incomplete)).toThrow('changed');
  expect(counts(db)).toEqual(before);
  deleteCreation(db, saved.id, saved.revision);
  expect(listCreations(db)).toEqual([]);
});
it.each([
  { designatedHitter: true, generalDesignatedHitter: true },
  { designatedHitter: false, continuousBattingOrder: true },
])(
  'carries Moon playing rules through creation, draft preview and publication (%o)',
  (lineupRules) => {
    using db = fixture();
    const base = previewCreation(db, {
      id: 'moon-rules',
      seed: 91,
      template: 'continental',
      name: 'Moon Rules',
      classification: 'moon',
    });
    const configuration = {
      ...base,
      season: {
        ...base.season,
        rules: {
          ...base.season.rules,
          ...lineupRules,
          regulationInnings: 7,
          mercyRule: { runsAhead: 10, afterInning: 5, postseason: true },
        },
      },
    };
    const saved = storeCreation(db, 'moon-rules', 0, configuration);
    const league = completeCreation(db, saved.id, {
      revision: saved.revision,
      configuration: saved.configuration,
    });
    const initialDraft = readDraft(db, league.id);
    expect(initialDraft.draft.rules).toMatchObject(configuration.season.rules);
    const updated = saveDraft(db, league.id, {
      revision: initialDraft.revision,
      draft: { ...initialDraft.draft, rules: configuration.season.rules },
    });
    expect(previewDraft(db, league.id, 0).games).toBeGreaterThan(0);
    publishDraft(db, league.id, updated.revision, null, 0);
    const publishedRules = JSON.parse(readSeason(db, league.id)!.rules);
    expect(publishedRules).toMatchObject(configuration.season.rules);
  },
);

it('rejects Moon innings in initial Sun creation', () => {
  using db = fixture();
  const base = previewCreation(db, {
    id: 'sun-rules',
    seed: 91,
    template: 'continental',
    name: 'Sun Rules',
    classification: 'sun',
  });
  expect(() =>
    storeCreation(db, 'sun-rules', 0, {
      ...base,
      season: {
        ...base.season,
        rules: { ...base.season.rules, regulationInnings: 7 },
      },
    }),
  ).toThrow();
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
    season: { ...config.season, preset: 'full' },
  });
  const league = completeCreation(db, saved.id, {
    revision: saved.revision,
    configuration: saved.configuration,
  });
  expect(league.season).toBeNull();
  const finances = db
    .prepare(
      `SELECT b.annual_budget,sum(c.salary) AS payroll,min(c.start_club_season_ordinal) AS start
    FROM club_budgets b JOIN player_contracts c ON c.team_id=b.team_id
    JOIN teams t ON t.id=b.team_id JOIN divisions d ON d.id=t.division_id WHERE d.league_id=? GROUP BY b.team_id`,
    )
    .all(league.id);
  expect(finances).toHaveLength(saved.configuration.teams.length);
  for (const club of finances) {
    expect(club.payroll).toBe(Math.floor(Number(club.annual_budget) * 0.7));
    expect(club.start).toBe(1);
  }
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
  const assignments = draft.draft.divisions.flatMap(({ teams }) => teams);
  expect(assignments).toHaveLength(config.teams.length);
  for (const team of assignments) {
    expect(team.managerId).toBe(`${team.id}-manager-1`);
    expect(db.prepare('SELECT id FROM managers WHERE id=?').get(team.managerId!)).toBeTruthy();
  }
  expect(previewDraft(db, league.id).ready).toBe(true);
  publishDraft(db, league.id, draft.revision, null);
  for (const team of assignments) {
    expect(
      db.prepare('SELECT manager_id FROM season_managers WHERE team_id=?').get(team.id)?.manager_id,
    ).toBe(team.managerId);
  }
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
      season: { ...base.season, preset: 'full' as const },
    };
    const league = completeCreation(db, 'format', { revision: 0, configuration: config });
    expect(readDraft(db, league.id).draft.divisions).toHaveLength(count);
    expect(previewDraft(db, league.id).ready).toBe(true);
  },
);

it('publishes a five-club monthly Quarter season with persisted format and byes', () => {
  using db = fixture();
  const base = previewCreation(db, {
    id: 'isles',
    seed: 91,
    template: 'continental',
    name: 'Isles',
  });
  const division = { id: 'isles-division', name: 'Isles' };
  const configuration = {
    ...base,
    divisions: [division],
    teams: base.teams.slice(0, 5).map((team) => ({ ...team, divisionId: division.id })),
    season: { ...base.season, preset: 'quarter' as const, mode: 'monthly' as const },
  };
  const league = completeCreation(db, 'isles', { revision: 0, configuration });
  const draft = readDraft(db, league.id);
  expect(draft.draft).toMatchObject({ preset: 'quarter', mode: 'monthly', partner: '' });
  const now = Date.parse('2027-01-15T12:00:00Z');
  expect(previewDraft(db, league.id, now).ready).toBe(true);

  publishDraft(db, league.id, draft.revision, null, now);

  const season = readSeason(db, league.id)!;
  expect(season.preset).toBe('quarter');
  expect(season.openingDate).toBeTruthy();
  expect(JSON.parse(season.rules).monthlyCalendar).toBe('isle-weekly-v1');
  expect(
    db.prepare('SELECT count(*) AS games FROM scheduled_games WHERE season_id=?').get(season.id)
      ?.games,
  ).toBe(100);
  expect(
    db
      .prepare(
        'SELECT count(*) AS games FROM scheduled_games WHERE season_id=? GROUP BY slate ORDER BY slate',
      )
      .all(season.id)
      .map(({ games }) => games),
  ).toEqual(Array.from({ length: 50 }, () => 2));
  expect(
    db
      .prepare(
        `SELECT team_id,count(*) AS games FROM (
          SELECT home_team_id AS team_id FROM scheduled_games WHERE season_id=?
          UNION ALL
          SELECT away_team_id AS team_id FROM scheduled_games WHERE season_id=?
        ) GROUP BY team_id ORDER BY team_id`,
      )
      .all(season.id, season.id)
      .map(({ games }) => games),
  ).toEqual([40, 40, 40, 40, 40]);

  db.prepare('UPDATE player_contracts SET seasons=5').run();
  const renewalNow = Date.parse('2027-02-10T12:00:00Z');
  completeSeason(db, league.id, renewalNow);
  db.prepare("UPDATE offseason_windows SET phase='repair',next_due=NULL WHERE season_id=?").run(
    season.id,
  );
  const renewalDraft = readDraft(db, league.id);
  const updatedDraft = saveDraft(db, league.id, {
    revision: renewalDraft.revision,
    draft: { ...renewalDraft.draft, preset: 'full' },
  });
  publishDraft(db, league.id, updatedDraft.revision, null, renewalNow);
  expect(readSeason(db, league.id, 2)?.openingDate).toBe('2027-03');
});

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

it('keeps an explicitly selected manager instead of the generated default', () => {
  using db = fixture();
  const candidate = creationOptions(db).managers[0]!;
  const config = previewCreation(db, {
    id: 'chosen-manager',
    seed: 19,
    template: 'continental',
    name: 'Manager League',
  });
  const teams = config.teams.map((team, index) =>
    index ? team : { ...team, managerId: candidate.id, managerRevision: candidate.revision },
  );
  const setup = { ...config, teams };
  const saved = storeCreation(db, 'manager-choice', 0, setup);
  const league = completeCreation(db, saved.id, {
    revision: saved.revision,
    configuration: saved.configuration,
  });
  const clubs = readDraft(db, league.id).draft.divisions.flatMap(({ teams: values }) => values);
  expect(clubs[0].managerId).toBe(candidate.id);
  expect(clubs[1].managerId).toBe(`${clubs[1].id}-manager-1`);
});

it('accepts every new jersey style in league setup drafts', () => {
  using db = fixture();
  const config = previewCreation(db, {
    id: 'uniforms',
    seed: 19,
    template: 'continental',
    name: 'Uniform League',
  });
  for (const jerseyStyle of ['4', '5', '6', '7'] as const) {
    const teams = config.teams.map((team, index) => (index ? team : { ...team, jerseyStyle }));
    expect(
      storeCreation(db, `uniform-${jerseyStyle}`, 0, { ...config, teams }).configuration.teams[0]
        .jerseyStyle,
    ).toBe(jerseyStyle);
  }
});

it('creates letter logos, updates them on rename, and preserves custom artwork', async () => {
  const { managedTeam, saveManagedTeam } =
    await import('#server/application/management/leagues/clubs');
  const { parseArtwork } = await import('#server/application/management/artwork/svg-artwork');
  using db = fixture();
  const config = previewCreation(db, {
    id: 'letters',
    seed: 93,
    template: 'continental',
    name: 'Letters',
    classification: 'moon',
  });
  const saved = storeCreation(db, 'letter-draft', 0, { ...config, defaultLetterLogos: true });
  const league = completeCreation(db, saved.id, {
    revision: saved.revision,
    configuration: saved.configuration,
  });
  const first = db
    .prepare(
      `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id=? ORDER BY t.id LIMIT 1`,
    )
    .get(league.id)!;
  let team = managedTeam(db, String(first.id));
  expect(team.defaultLetterLogos).toBe(true);
  expect(team.logoId).toBe(`default-letter-${team.name.trim()[0].toLowerCase()}`);
  const svg = String(db.prepare('SELECT svg FROM artwork WHERE id=?').get(team.logoId!)?.svg);
  expect(parseArtwork(svg, 'logo', { primary: '#123456', secondary: '#abcdef' }).svg).toMatch(
    /fill="#123456".*stroke="#abcdef"/,
  );
  team = saveManagedTeam(db, team.id, {
    ...team,
    name: 'Zephyrs',
    draftRevision: readDraft(db, league.id).revision,
  });
  expect(team.logoId).toBe('default-letter-z');
  const custom = stageArtwork(db, {
    kind: 'logo',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>',
  });
  team = saveManagedTeam(db, team.id, {
    ...team,
    name: 'Owls',
    logoId: custom.id,
    draftRevision: readDraft(db, league.id).revision,
  });
  expect(team.logoId).toBe(custom.id);
  team = saveManagedTeam(db, team.id, {
    ...team,
    name: 'Étoiles',
    logoId: null,
    draftRevision: readDraft(db, league.id).revision,
  });
  expect(team.logoId).toBeNull();
});

it('creates and publishes two compatible four-club Isles leagues', async () => {
  const { compatibleLeagueDraft } =
    await import('#server/application/management/leagues/compatible');
  using db = fixture();
  const first = previewCreation(db, {
    id: 'isles-a',
    seed: 991,
    template: 'isles',
    name: 'First Isles',
    classification: 'moon',
  });
  expect(first.divisions).toHaveLength(1);
  expect(first.teams).toHaveLength(4);
  expect(first.teams.every((team) => team.divisionId === first.divisions[0].id)).toBe(true);
  const saved = storeCreation(db, 'isles-a', 0, first);
  const leagueA = completeCreation(db, saved.id, {
    revision: saved.revision,
    configuration: saved.configuration,
  });
  const partner = compatibleLeagueDraft(db, leagueA.id)!;
  expect(partner).toMatchObject({ template: 'isles', clubCount: 4 });
  const second = previewCreation(db, {
    id: 'isles-b',
    seed: 992,
    template: 'isles',
    name: 'Second Isles',
    classification: 'moon',
    partnerLeagueId: leagueA.id,
    partnerRevision: partner.revision,
  });
  const savedB = storeCreation(db, 'isles-b', 0, second);
  const leagueB = completeCreation(db, savedB.id, {
    revision: savedB.revision,
    configuration: savedB.configuration,
  });
  const draftA = readDraft(db, leagueA.id),
    draftB = readDraft(db, leagueB.id);
  expect(draftA.draft.partner).toBe(leagueB.id);
  expect(draftB.draft.partner).toBe(leagueA.id);
  expect(previewDraft(db, leagueA.id).ready).toBe(true);
  publishDraft(db, leagueA.id, draftA.revision, draftB.revision);
  const games = db
    .prepare(
      'SELECT count(*) AS total, sum(away_season_id IS NOT NULL) AS shared FROM scheduled_games WHERE season_id IN (?,?)',
    )
    .get(`${leagueA.id}-1`, `${leagueB.id}-1`)!;
  expect(games).toMatchObject({ total: 648, shared: 144 });
});

it('applies the two-team format to current four-club seasons before playoffs only', async () => {
  const { migrations } = await import('#server/infrastructure/storage/migrations');
  using db = fixture();
  const config = previewCreation(db, {
    id: 'migration-isles',
    seed: 97,
    template: 'isles',
    name: 'Migration Isles',
    classification: 'moon',
  });
  const creation = storeCreation(db, 'migration-isles', 0, {
    ...config,
    season: { ...config.season, preset: 'short' },
  });
  const league = completeCreation(db, creation.id, {
    revision: creation.revision,
    configuration: creation.configuration,
  });
  const draft = readDraft(db, league.id);
  publishDraft(db, league.id, draft.revision, undefined);
  const id = `${league.id}-1`;
  db.prepare("UPDATE seasons SET rules=json_remove(rules,'$.playoffFormat') WHERE id=?").run(id);
  const playoffMigration = migrations.find(
    (migration) =>
      typeof migration === 'string' && migration.includes('single-division-final-three'),
  );
  if (typeof playoffMigration !== 'string') throw new Error('Playoff migration not found.');
  db.exec(playoffMigration);
  expect(
    db.prepare("SELECT rules ->> '$.playoffFormat' AS format FROM seasons WHERE id=?").get(id)
      ?.format,
  ).toBe('single-division-final-three');
  db.prepare("UPDATE seasons SET rules=json_remove(rules,'$.playoffFormat') WHERE id=?").run(id);
  db.prepare("INSERT INTO season_playoffs(season_id,seeds) VALUES(?, '[]')").run(id);
  db.exec(playoffMigration);
  expect(
    db.prepare("SELECT rules ->> '$.playoffFormat' AS format FROM seasons WHERE id=?").get(id)
      ?.format,
  ).toBeNull();
});

it('does not carry a two-team playoff rule into an eight-club single-division season', async () => {
  const { readSeason } = await import('#server/baseball/league/repository');
  using db = fixture();
  const first = previewCreation(db, {
    id: 'eight-a',
    seed: 101,
    template: 'isles',
    name: 'Eight Isles',
    classification: 'moon',
  });
  const more = previewCreation(db, {
    id: 'eight-b',
    seed: 102,
    template: 'isles',
    name: 'Other Isles',
    classification: 'moon',
  });
  const teams = [
    ...first.teams,
    ...more.teams.map((team, index) => ({
      ...team,
      divisionId: first.divisions[0].id,
      abbreviation: `EX${index + 1}`,
    })),
  ];
  const creation = storeCreation(db, 'eight-a', 0, { ...first, teams });
  const league = completeCreation(db, creation.id, {
    revision: creation.revision,
    configuration: creation.configuration,
  });
  db.prepare(
    "UPDATE league_drafts SET configuration=json_set(configuration,'$.rules.playoffFormat','single-division-final-three') WHERE league_id=?",
  ).run(league.id);
  const draft = readDraft(db, league.id);
  publishDraft(db, league.id, draft.revision, undefined);
  expect(JSON.parse(readSeason(db, league.id)!.rules).playoffFormat).toBeUndefined();
});

it('generates and completes women’s and open league rosters in their selected ecosystems', () => {
  using db = fixture();
  for (const ecosystem of ['women', 'open'] as const) {
    const preview = previewCreation(db, {
      id: `ecosystem-${ecosystem}`,
      seed: 93,
      template: 'isles',
      classification: 'moon',
      locale: 'ja',
      ecosystem,
    });
    const profiles = preview.teams.flatMap(({ players }) =>
      players.flatMap((player) => (player.kind === 'generated' ? [player.profile] : [])),
    );
    expect(profiles.length).toBeGreaterThan(0);
    expect(
      profiles.every(({ gender }) => gender === 'F' || (ecosystem === 'open' && gender === 'M')),
    ).toBe(true);
    if (ecosystem === 'open') {
      expect(profiles.some(({ gender }) => gender === 'M')).toBe(true);
      expect(profiles.some(({ gender }) => gender === 'F')).toBe(true);
    }
    const league = completeCreation(db, `ecosystem-${ecosystem}`, {
      revision: 0,
      configuration: preview,
    });
    const invalid = db
      .prepare(
        `SELECT 1 FROM players p JOIN player_memberships m ON m.player_id=p.id
      JOIN team_ecosystems t ON t.team_id=m.team_id WHERE t.league_id=? AND
      (NOT EXISTS(SELECT 1 FROM player_ecosystems e WHERE e.player_id=p.id AND e.ecosystem=?)
        OR (?='women' AND json_extract(p.player,'$.gender')<>'F')) LIMIT 1`,
      )
      .get(league.id, ecosystem, ecosystem);
    expect(invalid).toBeUndefined();
  }
});

it('selects only eligible women from the unsigned pool for a women’s setup', () => {
  using db = fixture();
  const female = draftPlayer(db, { role: 'pitcher', firstName: 'Pool', lastName: 'Woman' }).id;
  const male = draftPlayer(db, { role: 'pitcher', firstName: 'Pool', lastName: 'Man' }).id;
  db.prepare("UPDATE players SET player=json_set(player,'$.gender','F') WHERE id=?").run(female);
  for (const id of [female, male])
    db.prepare("INSERT INTO player_ecosystems(player_id,ecosystem) VALUES(?,'women')").run(id);
  const preview = previewCreation(db, {
    id: 'women-pool',
    seed: 94,
    template: 'isles',
    classification: 'moon',
    ecosystem: 'women',
  });
  const selected = preview.teams
    .flatMap(({ players }) => players)
    .flatMap((player) => (player.kind === 'existing' ? [player.playerId] : []));
  expect(selected).toContain(female);
  expect(selected).not.toContain(male);
});

it('generates newly added clubs in the league ecosystem', () => {
  using db = fixture();
  const league = createManagedLeague(db, {
    template: 'continental',
    seed: 95,
    name: 'Women’s League',
    ecosystem: 'women',
    classification: 'moon',
  });
  const { draft, revision } = readDraft(db, league.id);
  const division = draft.divisions[0];
  const club = createManagedTeam(db, league.id, {
    revision,
    divisionId: division.id,
    cityId: division.teams[0].cityId,
    name: 'New Club',
    abbreviation: 'NEW',
    primaryColor: '#123456',
    secondaryColor: '#abcdef',
  });
  const counts = db
    .prepare(
      `SELECT count(*) AS total,
    sum(CASE WHEN json_extract(p.player,'$.gender')<>'F' THEN 1 ELSE 0 END) AS invalid
    FROM player_memberships m JOIN players p ON p.id=m.player_id
    WHERE m.team_id=? AND m.ended_at IS NULL`,
    )
    .get(club.id);
  expect(Number(counts?.total)).toBeGreaterThan(0);
  expect(counts?.invalid).toBe(0);
});
