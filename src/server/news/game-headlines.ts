import type { DatabaseSync } from 'node:sqlite';
import { playerDisplayName } from '#helpers/player-display-name';
import type { GameResult } from '#models/game-result';
import type { NotableGameTracking } from '#models/game-result';
import { gameLink, playerLink, publishHeadline, publicHeadlinePlayerName } from './headlines.ts';
import { standardInjuries } from '#data/simulation/standard-injuries';
import { publishGameMilestones, type GameHeadlineBase } from './game-milestones.ts';

export function gameHeadlines(db: DatabaseSync, gameId: string, tracking?: NotableGameTracking) {
  const row = db
    .prepare(
      `SELECT g.*,s.league_id,r.completed_at,r.box_score,r.forfeiting_side,run.snapshot
    FROM scheduled_games g JOIN seasons s ON s.id=g.season_id JOIN league_game_results r ON r.game_id=g.id
    JOIN league_game_runs run ON run.game_id=g.id WHERE g.id=?`,
    )
    .get(gameId);
  if (!row) return;
  const snapshot = JSON.parse(String(row.snapshot)) as { result?: GameResult };
  const result = snapshot.result;
  if (!result) return;
  const now = Number(row.completed_at);
  const sides = ['away', 'home'] as const;
  const season = (side: (typeof sides)[number]) =>
    String(side === 'away' ? (row.away_season_id ?? row.season_id) : row.season_id);
  const team = (side: (typeof sides)[number]) => String(row[side + '_team_id']);
  for (const injury of result.injuries ?? [])
    injuryHeadline(db, gameId, injury.playerId, team(injury.side), injury.gamesOut);
  const base = (side: (typeof sides)[number]) => ({
    teamId: team(side),
    seasonId: season(side),
    now,
    links: [gameLink(String(row.league_id), gameId)],
  });
  const bases = { away: base('away'), home: base('home') };
  if (!result.forfeit) {
    if (Math.max(result.home.innings.length, result.away.innings.length) >= 14) {
      const opponent = String(
        db.prepare('SELECT name FROM teams WHERE id=?').get(team('away'))?.name ?? '',
      );
      publishHeadline(db, {
        ...bases.home,
        id: gameId + ':marathon',
        kind: 'marathonGame',
        values: { opponent },
      });
    }
    const plays = tracking?.plays ?? [];
    for (const side of sides) {
      const best =
        plays.find((p) => p.side === side && p.kind === 'perfectGame') ??
        plays.find((p) => p.side === side && p.kind === 'noHitter');
      if (best) {
        const kind = best.kind === 'perfectGame' ? 'perfectGame' : 'noHitter';
        const player = best.playerId && publicHeadlinePlayerName(db, best.playerId);
        publishHeadline(db, {
          ...bases[side],
          id: gameId + ':' + kind + ':' + side,
          kind,
          ...(player &&
            best.playerId && {
              values: { player },
              subject: playerLink(best.playerId, player),
            }),
        });
      }
    }
    grandSlamHeadlines(db, gameId, result, base);
  }
  resultHeadlines(db, gameId, result, row.phase, base, team);
  publishGameMilestones(db, gameId, result, String(row.phase), bases);
}

function resultHeadlines(
  db: DatabaseSync,
  gameId: string,
  result: GameResult,
  phase: unknown,
  base: (side: 'away' | 'home') => GameHeadlineBase,
  team: (side: 'away' | 'home') => string,
) {
  const sides = ['away', 'home'] as const;
  const now = base('home').now;
  const season = (side: 'away' | 'home') => base(side).seasonId;
  const winner = result.forfeit
    ? result.forfeit.losingSide === 'away'
      ? 'home'
      : 'away'
    : result.home.runs > result.away.runs
      ? 'home'
      : 'away';
  const loser = winner === 'home' ? 'away' : 'home';
  const score = result[winner].runs + '–' + result[loser].runs;
  const opponent = String(
    db.prepare('SELECT name FROM teams WHERE id=?').get(team(loser))?.name ?? '',
  );
  if (phase === 'postseason')
    publishHeadline(db, {
      ...base(winner),
      id: gameId + ':postseason',
      kind: 'postseasonGame',
      values: { score, opponent },
    });
  else if (result[winner].runs - result[loser].runs >= 10)
    publishHeadline(db, {
      ...base(winner),
      id: gameId + ':blowout',
      kind: 'blowout',
      values: { score, opponent },
    });
  if (phase === 'regular') {
    for (const id of new Set(sides.map(season))) clinchHeadlines(db, id, now);
    for (const side of sides) {
      const form = db
        .prepare('SELECT winning,streak FROM stats_team_form WHERE season_id=? AND team_id=?')
        .get(season(side), team(side));
      if (Number(form?.streak) === 10) {
        const latest = db
          .prepare(
            `SELECT g.id FROM season_schedule g
          JOIN league_game_results r ON r.game_id=g.id
          WHERE g.calendar_season_id=? AND g.phase='regular' AND (g.home_team_id=? OR g.away_team_id=?)
          ORDER BY g.slate DESC,g.calendar_slot DESC,g.id DESC LIMIT 1`,
          )
          .get(season(side), team(side), team(side));
        const kind = form?.winning ? 'winStreak' : 'lossStreak';
        publishHeadline(db, {
          ...base(side),
          milestone: true,
          id: season(side) + ':' + team(side) + ':' + kind + ':' + String(latest?.id ?? gameId),
          kind,
        });
      }
    }
  }
}

function grandSlamHeadlines(
  db: DatabaseSync,
  gameId: string,
  result: GameResult,
  base: (side: 'away' | 'home') => GameHeadlineBase,
) {
  result.plays.forEach((play, index) => {
    if (play.outcome !== 'homeRun' || play.scoredPlayerIds.length !== 4) return;
    const player = db
      .prepare('SELECT player FROM players WHERE id=? AND public_known=1')
      .get(play.batterId);
    if (!player) return;
    const data = JSON.parse(String(player.player)) as {
      name?: string;
      firstName?: string;
      lastName?: string;
      nickname?: string;
    };
    const name = playerDisplayName({
      ...data,
      name: data.name ?? [data.firstName, data.lastName].filter(Boolean).join(' '),
    });
    publishHeadline(db, {
      ...base(play.batting),
      id: gameId + ':slam:' + index,
      kind: 'grandSlam',
      values: { player: name },
      subject: playerLink(play.batterId, name),
    });
  });
}

export function injuryHeadline(
  db: DatabaseSync,
  gameId: string,
  playerId: string,
  teamId: string,
  gamesOut: number,
) {
  // The role determines the range used by the injury simulator.
  const p = db
    .prepare('SELECT role,player FROM players WHERE id=? AND public_known=1')
    .get(playerId);
  const g = db
    .prepare(
      `SELECT g.season_id,g.away_season_id,g.away_team_id,s.league_id
      FROM scheduled_games g JOIN seasons s ON s.id=g.season_id WHERE g.id=?`,
    )
    .get(gameId);
  if (!p || !g) return;
  const range =
    p.role === 'pitcher' ? standardInjuries.pitcher.gamesOut : standardInjuries.batter.gamesOut;
  if (gamesOut < Math.ceil(range[0] + 0.75 * (range[1] - range[0]))) return;
  const data = JSON.parse(String(p.player)) as {
    name?: string;
    firstName?: string;
    lastName?: string;
    nickname?: string;
  };
  const name = playerDisplayName({
    ...data,
    name: data.name ?? [data.firstName, data.lastName].filter(Boolean).join(' '),
  });
  publishHeadline(db, {
    id: gameId + ':injury:' + playerId,
    kind: 'injury',
    teamId,
    seasonId: String(g.away_team_id === teamId ? (g.away_season_id ?? g.season_id) : g.season_id),
    now: Number(
      db.prepare('SELECT completed_at FROM league_game_results WHERE game_id=?').get(gameId)
        ?.completed_at ?? Date.now(),
    ),
    values: { player: name, days: String(gamesOut) },
    subject: playerLink(playerId, name),
    links: [gameLink(String(g.league_id), gameId)],
  });
}

export function postseasonHeadlines(
  db: DatabaseSync,
  seasonId: string,
  now: number,
  series: readonly { id: string; winner: string; opponent: string }[] = [],
) {
  const row = db
    .prepare('SELECT seeds,champion_team_id FROM season_playoffs WHERE season_id=?')
    .get(seasonId);
  if (!row) return;
  const seeds = JSON.parse(String(row.seeds)) as { team: { id: string }; berth: string }[];
  for (const item of series)
    publishHeadline(db, {
      id: seasonId + ':series:' + item.id,
      kind: 'series',
      teamId: item.winner,
      seasonId,
      now,
      milestone: true,
      values: { opponent: item.opponent },
    });
  for (const seed of seeds) {
    publishHeadline(db, {
      milestone: true,
      id: seasonId + ':berth:' + seed.team.id,
      kind: seed.berth === 'division' ? 'division' : 'wildCard',
      teamId: seed.team.id,
      seasonId,
      now,
    });
  }
  if (seeds[0])
    publishHeadline(db, {
      milestone: true,
      id: seasonId + ':postseason',
      kind: 'postseason',
      teamId: seeds[0].team.id,
      seasonId,
      now,
    });
  if (typeof row.champion_team_id === 'string') {
    publishHeadline(db, {
      milestone: true,
      id: seasonId + ':champion',
      kind: 'champion',
      teamId: row.champion_team_id,
      seasonId,
      now,
    });
  }
}

/** Count remaining games conservatively so a berth is announced only when no rival can catch it. */
function clinchHeadlines(db: DatabaseSync, seasonId: string, now: number) {
  const teams = db
    .prepare(
      `SELECT t.id,sc.division_id,coalesce(f.wins,0) wins,coalesce(f.losses,0) losses,
    (SELECT count(*) FROM season_schedule g LEFT JOIN league_game_results r ON r.game_id=g.id
     WHERE g.calendar_season_id=? AND g.phase='regular' AND (g.home_team_id=t.id OR g.away_team_id=t.id)
       AND r.game_id IS NULL) remaining
    FROM season_clubs sc JOIN teams t ON t.id=sc.team_id
    LEFT JOIN stats_team_form f ON f.season_id=sc.season_id AND f.team_id=t.id
    WHERE sc.season_id=?`,
    )
    .all(seasonId, seasonId);
  const divisions = new Set(teams.map((t) => String(t.division_id)));
  const outranks = (a: Record<string, unknown>, b: Record<string, unknown>) => {
    const playedA = Number(a.wins) + Number(a.losses) + Number(a.remaining);
    const playedB = Number(b.wins) + Number(b.losses) + Number(b.remaining);
    return Number(a.wins) * playedB > (Number(b.wins) + Number(b.remaining)) * playedA;
  };
  for (const t of teams) {
    const rivals = teams.filter((x) => x.id !== t.id);
    if (!Number(t.wins) || !divisions.size) continue;
    const divisionWon = rivals
      .filter((x) => x.division_id === t.division_id)
      .every((x) => outranks(t, x));
    // Each other division removes at least one club from the wild card race.
    const possibleAhead = [...divisions].reduce((count, division) => {
      const candidates = rivals.filter((x) => x.division_id === division && !outranks(t, x)).length;
      return count + (division === t.division_id ? candidates : Math.max(0, candidates - 1));
    }, 0);
    const wildCard = !divisionWon && divisions.size < 4 && possibleAhead < 4 - divisions.size;
    if (divisionWon || wildCard)
      publishHeadline(db, {
        milestone: true,
        id: seasonId + ':berth:' + t.id,
        kind: divisionWon ? 'division' : 'wildCard',
        teamId: String(t.id),
        seasonId,
        now,
      });
  }
}
