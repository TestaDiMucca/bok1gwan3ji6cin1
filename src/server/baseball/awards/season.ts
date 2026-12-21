import type { DatabaseSync } from 'node:sqlite';
import type { ScoutingEvaluation } from '#server/baseball/league/scouting/valuation';
import { evaluateScouting } from '#server/baseball/league/scouting/valuation';
import { seasonScoutingInputs } from '#server/baseball/league/scouting/season-inputs';
import { readDivisions } from '#server/baseball/league/repository';
import { divisionStandings, readRecords } from '#server/baseball/league/stats/stats-repository';
import { awardPolicy } from '#data/awards/policy';
import { awardNames, type AwardCategory } from '#models/awards';
import { publishHeadline, playerLink } from '#server/world/news/headlines';
import { rankAward, type AwardCandidate, type AwardChoice, type RookieState } from './ranking.ts';
import { championshipMvp } from './championship.ts';
import { displayPlayerName } from '#server/baseball/players/display-name';
import { recordSeasonAwards } from '#server/baseball/records/season';

const individual = [
  'mvp',
  'rookie',
  'pearlPitch',
  'diamondBat',
  'opalGlove',
  'mostImproved',
] as const;

export function queueAwards(db: DatabaseSync, season: string, now: number) {
  db.prepare(
    "INSERT INTO award_runs(season_id,status,policy,cutoff) VALUES(?,'pending',?,?) ON CONFLICT DO NOTHING",
  ).run(season, awardPolicy.version, now);
}

/** Keep a failed award operation from rolling back the championship or blocking other leagues. */
export function completeAwards(db: DatabaseSync, season: string, now: number): boolean {
  if (!db.isTransaction) throw new Error('Awards require a writer transaction.');
  queueAwards(db, season, now);
  const run = db.prepare('SELECT status FROM award_runs WHERE season_id=?').get(season)!;
  if (run.status === 'complete') return true;
  if (run.status === 'blocked') return false;
  db.exec('SAVEPOINT season_awards');
  try {
    commitAwards(db, season, now);
    recordSeasonAwards(db, season);
    db.prepare("UPDATE award_runs SET status='complete',reason=NULL WHERE season_id=?").run(season);
    db.exec('RELEASE season_awards');
    return true;
  } catch (error) {
    db.exec('ROLLBACK TO season_awards; RELEASE season_awards');
    db.prepare("UPDATE award_runs SET status='blocked',reason=? WHERE season_id=?").run(
      error instanceof Error ? error.message : 'Award processing failed.',
      season,
    );
    return false;
  }
}

function commitAwards(db: DatabaseSync, seasonId: string, now: number) {
  const season = db
    .prepare(
      `SELECT s.*,l.name AS league_name,p.champion_team_id AS champion
    FROM seasons s JOIN leagues l ON l.id=s.league_id JOIN season_playoffs p ON p.season_id=s.id
    WHERE s.id=? AND p.champion_team_id IS NOT NULL AND l.competition_kind='ordinary'`,
    )
    .get(seasonId);
  if (!season) throw new Error('A completed ordinary championship is required.');
  const league = String(season.league_id);
  const champion = String(season.champion);
  const previous = db
    .prepare(
      'SELECT id FROM seasons WHERE league_id=? AND number<? AND schedule_published=1 ORDER BY number DESC LIMIT 1',
    )
    .get(league, season.number);
  const prior = previous
    ? previousEvaluations(db, String(previous.id))
    : new Map<string, ScoutingEvaluation>();
  const inputs = seasonScoutingInputs(db, seasonId);
  const evaluations = evaluateScouting(inputs);
  const rookies = rookieStates(db, league, Number(season.number));
  const candidates: AwardCandidate[] = evaluations.map((evaluation) => ({
    evaluation,
    rookie: rookies.state(evaluation.playerId),
    previous: prior.get(evaluation.playerId),
  }));
  const context = {
    seasonId,
    seasonName: String(season.display_name ?? season.number),
    seasonNumber: Number(season.number),
    leagueId: league,
    leagueName: String(season.league_name),
  };
  const write =
    db.prepare(`INSERT INTO season_awards(season_id,category,slot,recipient_type,recipient_id,context,evidence,reason)
    VALUES(?,?,?,?,?,?,?,?)`);
  const save = (
    category: AwardCategory,
    slot: string,
    type: 'player' | 'team' | undefined,
    id: string | undefined,
    team: string | undefined,
    evidence: unknown,
    reason?: string,
  ) => {
    const name = team && db.prepare('SELECT name FROM teams WHERE id=?').get(team)?.name;
    write.run(
      seasonId,
      category,
      slot,
      type ?? null,
      id ?? null,
      JSON.stringify({ ...context, ...(team && { teamId: team, teamName: name }) }),
      JSON.stringify(evidence),
      reason ?? null,
    );
    if (type === 'player' && id)
      db.prepare(
        `INSERT INTO award_modifiers(player_id,season_id,remaining_innings) VALUES(?,?,?)
        ON CONFLICT(player_id,season_id) DO UPDATE SET remaining_innings=excluded.remaining_innings`,
      ).run(id, seasonId, awardPolicy.innings);
  };
  const saveChoice = (choice: AwardChoice, team?: string) => {
    const player = choice.playerId;
    const club = team ?? (player ? awardClub(db, seasonId, player) : undefined);
    save(
      choice.category,
      'winner',
      player ? 'player' : undefined,
      player,
      club,
      {
        policy: awardPolicy.version,
        sourceSeasonId: seasonId,
        score: choice.score ?? null,
        ...(choice.gameIds && { gameIds: choice.gameIds }),
        ...(choice.category === 'mostImproved' && { previousSeasonId: previous?.id ?? null }),
        valuation:
          choice.category === 'championshipMvp'
            ? 'series-runs-v1'
            : (evaluations.find((e) => e.playerId === player)?.private.version ?? null),
      },
      choice.reason,
    );
  };
  for (const category of individual) saveChoice(rankAward(category, candidates));
  saveChoice(championshipMvp(db, seasonId, champion, inputs), champion);
  save('leagueTrophy', 'winner', 'team', champion, champion, { policy: awardPolicy.version });
  const records = readRecords(db, seasonId);
  const divisions = divisionStandings(readDivisions(db, league, seasonId), records);
  for (const division of divisions) {
    const winner = division.clubs[0]?.team.id;
    if (winner && records.has(winner))
      save('divisionPennant', division.id, 'team', winner, winner, {
        policy: awardPolicy.version,
        divisionId: division.id,
        wins: division.clubs[0].wins,
        losses: division.clubs[0].losses,
      });
    else
      save(
        'divisionPennant',
        division.id,
        undefined,
        undefined,
        undefined,
        { policy: awardPolicy.version, divisionId: division.id },
        'Division standings are unavailable.',
      );
  }
  const tracking = db
    .prepare('SELECT complete FROM award_roster_tracking WHERE season_id=?')
    .get(seasonId);
  if (tracking?.complete) {
    const members = db
      .prepare(
        'SELECT player_id FROM award_roster_members WHERE season_id=? AND team_id=? ORDER BY player_id',
      )
      .all(seasonId, champion);
    for (const member of members)
      save(
        'championshipRing',
        String(member.player_id),
        'player',
        String(member.player_id),
        champion,
        { policy: awardPolicy.version },
      );
  } else
    save(
      'championshipRing',
      'unavailable',
      undefined,
      undefined,
      champion,
      { policy: awardPolicy.version },
      'Champion roster history is incomplete.',
    );
  publishAwardNews(db, seasonId, champion, now);
}

function previousEvaluations(db: DatabaseSync, season: string) {
  const count = db
    .prepare(
      `SELECT count(*) AS n FROM season_schedule g JOIN league_game_results r ON r.game_id=g.id
    WHERE g.calendar_season_id=? AND g.phase='regular' AND r.counts_stats=1`,
    )
    .get(season);
  const result = new Map<string, ScoutingEvaluation>();
  for (const row of db
    .prepare(
      'SELECT player_id,games,public_report,private_evaluation FROM scouting_evaluations WHERE season_id=?',
    )
    .all(season)) {
    if (Number(row.games) !== Number(count?.n)) continue;
    result.set(String(row.player_id), {
      playerId: String(row.player_id),
      public: JSON.parse(String(row.public_report)),
      private: JSON.parse(String(row.private_evaluation)),
    });
  }
  return result;
}

function rookieStates(db: DatabaseSync, league: string, number: number) {
  const appeared = new Set(
    db
      .prepare(
        `SELECT DISTINCT t.player_id FROM stats_player_totals t
    JOIN seasons s ON s.id=t.season_id WHERE s.league_id=? AND s.number<?`,
      )
      .all(league, number)
      .map((r) => String(r.player_id)),
  );
  const unknown = Boolean(
    db
      .prepare(
        `SELECT 1 FROM seasons s JOIN award_roster_tracking t ON t.season_id=s.id
    WHERE s.league_id=? AND s.number<? AND t.complete=0 AND s.schedule_published=1
    AND EXISTS(SELECT 1 FROM season_schedule g JOIN league_game_results r ON r.game_id=g.id WHERE g.calendar_season_id=s.id) LIMIT 1`,
      )
      .get(league, number),
  );
  const newPlayers = new Set(
    db
      .prepare('SELECT player_id FROM award_new_players')
      .all()
      .map((r) => String(r.player_id)),
  );
  return {
    state: (id: string): RookieState =>
      appeared.has(id) ? 'ineligible' : unknown && !newPlayers.has(id) ? 'unknown' : 'eligible',
  };
}

function awardClub(db: DatabaseSync, season: string, player: string) {
  const row = db
    .prepare(
      `SELECT team_id FROM stats_player_totals WHERE season_id=? AND player_id=? AND phase='regular'
    ORDER BY coalesce(json_extract(batting,'$.g'),0)+coalesce(json_extract(pitching,'$.g'),0) DESC,team_id LIMIT 1`,
    )
    .get(season, player);
  return row ? String(row.team_id) : undefined;
}

function publishAwardNews(db: DatabaseSync, season: string, champion: string, now: number) {
  const rows = db
    .prepare(
      `SELECT a.category,a.recipient_id,a.recipient_type,a.context,p.player,p.public_known
    FROM season_awards a LEFT JOIN players p ON a.recipient_type='player' AND p.id=a.recipient_id
    WHERE a.season_id=? AND a.recipient_id IS NOT NULL ORDER BY a.category,a.slot`,
    )
    .all(season);
  for (const row of rows) {
    const category = row.category as AwardCategory;
    if (category === 'championshipRing' || category === 'allStar') continue;
    if (row.recipient_type === 'player' && !row.public_known) continue;
    const context = JSON.parse(String(row.context)) as { teamId?: string };
    const team =
      row.recipient_type === 'team' ? String(row.recipient_id) : (context.teamId ?? champion);
    const player = row.player
      ? (displayPlayerName(JSON.parse(String(row.player))) as { name: string })
      : undefined;
    publishHeadline(db, {
      id: `award/${season}/${category}/${team}`,
      kind: player ? 'award' : 'awardGroup',
      teamId: team,
      seasonId: season,
      now,
      milestone: true,
      values: { award: awardNames[category], recipient: player?.name ?? '' },
      links: player ? [playerLink(String(row.recipient_id), player.name)] : [],
    });
  }
  if (rows.some((r) => r.category === 'championshipRing'))
    publishHeadline(db, {
      id: `award/${season}/rings`,
      kind: 'awardGroup',
      teamId: champion,
      seasonId: season,
      now,
      milestone: true,
      values: { award: awardNames.championshipRing },
    });
}
