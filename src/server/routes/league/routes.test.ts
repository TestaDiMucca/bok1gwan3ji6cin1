import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { LeagueOverview, LeagueSlate, LeagueTeamDetail } from '#models/league/league';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/league/repository';
import { openLeagueDatabase } from '#server/storage/database';

it('serves an empty league, then reads the same roster after setup reruns and host restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-league-'));
  let app = buildApp({ dataDirectory: directory });
  try {
    expect((await app.inject('/api/league')).json()).toBeNull();
    expect((await app.inject('/api/league/schedule')).json()).toBeNull();
    expect((await app.inject('/api/league/teams/north-1')).statusCode).toBe(404);

    const database = openLeagueDatabase(directory);
    try {
      expect(initializeLeague(database, { seed: 2000, preset: 'full' })).toMatchObject({
        created: true,
      });
      expect(initializeLeague(database, { seed: 3300, preset: 'short' })).toMatchObject({
        created: false,
        seed: 2000,
        preset: 'full',
      });
      expect(database.prepare('SELECT count(*) AS count FROM scheduled_games').get()?.count).toBe(
        810,
      );
      database
        .prepare(
          `UPDATE players SET player = json_set(player, '$.name', ?, '$.firstName', ?, '$.lastName', ?)
        WHERE id IN (SELECT id FROM club_roster WHERE team_id = 'north-1' AND role = 'batter' AND slot = 1)`,
        )
        .run('陳 志明', '志明', '陳');
    } finally {
      database.close();
    }

    const league = (await app.inject('/api/league')).json<LeagueOverview>();
    expect(league.divisions.map(({ teams }) => teams.length)).toEqual([5, 5]);
    expect(league.season.schedulePublished).toBe(true);
    expect(league.upcoming).toMatchObject({ totalSlates: 162, number: 1 });
    expect((await app.inject('/api/league/schedule')).json()).toEqual(league.upcoming);
    const finalSlateUrl = '/api/league/schedule?slate=162';
    const finalSlate = (await app.inject(finalSlateUrl)).json<LeagueSlate>();
    expect(finalSlate.games).toHaveLength(5);
    expect((await app.inject('/api/league/schedule?slate=163')).statusCode).toBe(404);
    expect((await app.inject('/api/league/schedule/calendar')).json()).toEqual({ games: [] });
    expect((await app.inject('/api/league/schedule?slate=2.5')).statusCode).toBe(400);
    const path = `/api/league/teams/${league.divisions[0].teams[0].id}`;
    const team = (await app.inject(path)).json<LeagueTeamDetail>();
    expect(team.lineup).toHaveLength(9);
    const [firstBatter] = team.lineup;
    expect(firstBatter.name).toBe('Chen Zhiming');
    expect((await app.inject(`/api/league/players/${firstBatter.id}`)).json()).toMatchObject({
      name: 'Chen Zhiming',
      position: firstBatter.position,
    });
    expect(team.rotation).toHaveLength(5);
    expect(team.bench).toHaveLength(4);
    expect(team.bullpen).toHaveLength(7);
    expect(team.nextGames.map(({ slate }) => slate)).toEqual([1, 2, 3, 4, 5]);
    const lastPage = (await app.inject('/api/league/schedule?page=54')).json();
    expect(lastPage.slates.map(({ number }: LeagueSlate) => number)).toEqual([160, 161, 162]);
    expect((await app.inject('/api/league/schedule?page=55')).statusCode).toBe(404);
    expect((await app.inject('/api/league/schedule?view=past')).json()).toMatchObject({
      view: 'past',
      slates: [],
      totalPages: 0,
    });
    expect((await app.inject('/api/league/schedule?view=upcoming&slate=5')).json()).toMatchObject({
      view: 'upcoming',
      number: 2,
      slates: [{ number: 5 }, { number: 6 }, { number: 7 }],
    });
    expect((await app.inject('/api/league/schedule?view=invalid')).statusCode).toBe(400);
    expect(team.nextGames[0]?.id).toBe(
      league.upcoming?.games.find(
        ({ home, away }) => home.id === team.team.id || away.id === team.team.id,
      )?.id,
    );
    await app.close();
    app = buildApp({ dataDirectory: directory });
    expect((await app.inject('/api/league')).json()).toEqual(league);
    expect((await app.inject(path)).json()).toEqual(team);
    expect((await app.inject(finalSlateUrl)).json()).toEqual(finalSlate);
    expect((await app.inject('/api/exhibition')).json()).toMatchObject({
      snapshot: { status: 'waiting' },
    });
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('projects a three-division wild card race with unfinished games', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-race-'));
  const database = openLeagueDatabase(directory);
  initializeLeague(database, { seed: 31, preset: 'short' });
  database
    .prepare(
      "INSERT INTO divisions(id, league_id, name, ordinal) VALUES('third', 'continental', 'Third', 3)",
    )
    .run();
  database
    .prepare(
      "INSERT INTO season_divisions(season_id, division_id, name, ordinal) VALUES('continental-1', 'third', 'Third', 3)",
    )
    .run();
  database
    .prepare(
      "UPDATE season_clubs SET division_id='third' WHERE season_id='continental-1' AND team_id='north-1'",
    )
    .run();
  database.close();
  const app = buildApp({ dataDirectory: directory });
  try {
    const response = await app.inject('/api/league/standings');
    expect(response.statusCode).toBe(200);
    const divisions = response.json<import('#models/league/league-stats').DivisionStandings[]>();
    expect(divisions).toHaveLength(3);
    expect(
      divisions
        .flatMap(({ clubs }) => clubs)
        .filter(({ playoffRace }) => playoffRace?.berth === 'division'),
    ).toHaveLength(3);
    expect(
      divisions
        .flatMap(({ clubs }) => clubs)
        .filter(({ playoffRace }) => playoffRace?.berth === 'wildCard'),
    ).toHaveLength(7);
    expect(divisions.every(({ clubs }) => clubs[0].playoffRace?.berth === 'division')).toBe(true);
    expect((await app.inject('/api/league/standings')).json()).toEqual(divisions);
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
