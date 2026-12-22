import type { DatabaseSync } from 'node:sqlite';
import type {
  PublicUmpireGame,
  PublicUmpireProfile,
  PublicUmpireSeason,
  UmpireScorecard,
} from '#models/umpire';
import { addScorecards, readScorecard, scorecardSumColumns } from './scorecard.ts';
import { seasonLabel } from '#server/baseball/league/season-label';

export function readUmpireProfile(db: DatabaseSync, id: string): PublicUmpireProfile | undefined {
  const crew = db
    .prepare(
      `SELECT c.id,c.chief,c.portrait,l.id AS leagueId,l.name AS leagueName
     FROM umpire_crews c JOIN leagues l ON l.id=c.league_id WHERE c.id=?`,
    )
    .get(id);
  if (!crew) return undefined;
  const rows = db
    .prepare(
      `SELECT s.id,s.number,s.seed,s.scheduling_mode AS mode,s.opening_date AS openingDate,
       s.display_name AS displayName,s.abbreviation,a.phase,count(*) AS games,${scorecardSumColumns}
     FROM umpire_game_audits a JOIN seasons s ON s.id=a.season_id
     WHERE a.crew_id=? GROUP BY s.id,a.phase ORDER BY s.number DESC,a.phase`,
    )
    .all(id);
  const seasons = rows.map((row): PublicUmpireProfile['seasons'][number] => {
    const phase = row.phase as 'regular' | 'postseason';
    const label = seasonLabel({
      id: String(row.id),
      number: Number(row.number),
      seed: Number(row.seed),
      mode: row.mode as import('#models/league/league').SchedulingMode,
      openingDate: row.openingDate as string | null,
      displayName: row.displayName as string | null,
      abbreviation: row.abbreviation as string | null,
    });
    const {
      pitches,
      correct,
      edgePitches,
      edgeCorrect,
      consistent,
      comparable,
      baserunnerCalls,
      baserunnerCorrect,
    } = row;
    const card = {
      pitches,
      correct,
      edgePitches,
      edgeCorrect,
      consistent,
      comparable,
      baserunnerCalls,
      baserunnerCorrect,
    } as unknown as UmpireScorecard;
    return {
      number: label.number,
      name: label.name,
      phase,
      games: Number(row.games),
      card,
    };
  });
  return {
    id: String(crew.id),
    chief: String(crew.chief),
    portrait: JSON.parse(String(crew.portrait)),
    league: { id: String(crew.leagueId), name: String(crew.leagueName) },
    career: {
      games: seasons.reduce((sum, row) => sum + row.games, 0),
      card: addScorecards(seasons.map(({ card }) => card)),
    },
    seasons,
  };
}

export function readUmpireSeason(db: DatabaseSync, seasonId: string): PublicUmpireSeason {
  const rows = db
    .prepare(
      `SELECT crew_id,chief,scorecard FROM umpire_game_audits
    WHERE season_id=? ORDER BY completed_at DESC,game_id DESC`,
    )
    .all(seasonId);
  const crews = new Map<
    string | null,
    { id: string | null; chief: string; games: number; card: UmpireScorecard }
  >();
  for (const row of rows) {
    const id = row.crew_id == null ? null : String(row.crew_id);
    const card = readScorecard(String(row.scorecard));
    const existing = crews.get(id);
    crews.set(id, {
      id,
      chief: existing?.chief ?? String(row.chief),
      games: (existing?.games ?? 0) + 1,
      card: existing ? addScorecards([existing.card, card]) : card,
    });
  }
  return { crews: [...crews.values()] };
}

export function readUmpireGame(db: DatabaseSync, gameId: string): PublicUmpireGame | undefined {
  const row = db
    .prepare(`SELECT chief,scorecard,calls FROM umpire_game_audits WHERE game_id=?`)
    .get(gameId);
  return (
    row && {
      chief: String(row.chief ?? 'Neutral crew'),
      card: readScorecard(String(row.scorecard)),
      calls: JSON.parse(String(row.calls)),
    }
  );
}
