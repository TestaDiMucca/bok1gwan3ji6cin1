import type { DatabaseSync } from 'node:sqlite';
import { scoutingValuation } from '#data/scouting/valuation';

export const hallPolicy = {
  version: 'hall-v1',
  // Require sustained ordinary-league play and a matching number of ready reports.
  minimumSeasons: 5,
  minimumReports: 5,
  // Leave places empty when no candidate reaches the merit threshold.
  minimumScore: 78,
  maximumInductees: 3,
  // Longevity and distinct honor years reach their full weights at these counts.
  longevitySeasons: 15,
  honorYears: 5,
  // Career scouting carries most of the score. Longevity and honor years add smaller shares.
  weights: { career: 0.85, longevity: 0.1, honors: 0.05 },
} as const;

interface HallCandidate {
  playerId: string;
  seasons: string[];
  reports: { seasonId: string; percentile: number }[];
  years: string[];
  score: number | null;
  mean: number | null;
}

export function hallElection(db: DatabaseSync, cutoff: number, zone: string) {
  const candidates = db
    .prepare(
      `SELECT p.id FROM players p
    WHERE (SELECT retired FROM honor_retirements r WHERE r.player_id=p.id AND r.recorded_at<=?
      ORDER BY r.recorded_at DESC,r.id DESC LIMIT 1)=1
      AND NOT EXISTS(SELECT 1 FROM hall_inductions h WHERE h.player_id=p.id)
    ORDER BY p.id`,
    )
    .all(cutoff);
  const seasons = db.prepare(`SELECT DISTINCT st.season_id FROM stats_player_totals st
    JOIN seasons s ON s.id=st.season_id JOIN leagues l ON l.id=s.league_id
    WHERE st.player_id=? AND st.phase='regular' AND l.competition_kind='ordinary'
      AND EXISTS(SELECT 1 FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id,
        json_each(CASE WHEN g.home_team_id=st.team_id AND g.season_id=st.season_id
          THEN json_extract(r.box_score,'$.home.batting') ELSE json_extract(r.box_score,'$.away.batting') END) b
        WHERE r.completed_at<=? AND r.counts_stats=1 AND g.phase='regular'
          AND ((g.home_team_id=st.team_id AND g.season_id=st.season_id)
            OR (g.away_team_id=st.team_id AND coalesce(g.away_season_id,g.season_id)=st.season_id))
          AND json_extract(b.value,'$.playerId')=st.player_id
          AND (coalesce(json_extract(b.value,'$.atBats'),0)+coalesce(json_extract(b.value,'$.walks'),0)>0
            OR EXISTS(SELECT 1 FROM json_each(r.box_score,
              CASE WHEN g.home_team_id=st.team_id AND g.season_id=st.season_id
                THEN '$.home.details.batting' ELSE '$.away.details.batting' END) d
              WHERE d.key=st.player_id AND json_extract(d.value,'$.plateAppearances')>0))
        UNION ALL
        SELECT 1 FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id,
          json_each(CASE WHEN g.home_team_id=st.team_id AND g.season_id=st.season_id
            THEN json_extract(r.box_score,'$.home.pitchingAppearances') ELSE json_extract(r.box_score,'$.away.pitchingAppearances') END) p
        WHERE r.completed_at<=? AND r.counts_stats=1 AND g.phase='regular'
          AND ((g.home_team_id=st.team_id AND g.season_id=st.season_id)
            OR (g.away_team_id=st.team_id AND coalesce(g.away_season_id,g.season_id)=st.season_id))
          AND json_extract(p.value,'$.playerId')=st.player_id
          AND coalesce(json_extract(p.value,'$.pitches'),0)>0
        UNION ALL
        SELECT 1 FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id,
          json_each(CASE WHEN g.home_team_id=st.team_id AND g.season_id=st.season_id
            THEN json_extract(r.box_score,'$.home.fielding') ELSE json_extract(r.box_score,'$.away.fielding') END) f
        WHERE r.completed_at<=? AND r.counts_stats=1 AND g.phase='regular'
          AND ((g.home_team_id=st.team_id AND g.season_id=st.season_id)
            OR (g.away_team_id=st.team_id AND coalesce(g.away_season_id,g.season_id)=st.season_id))
          AND json_extract(f.value,'$.playerId')=st.player_id AND json_extract(f.value,'$.outs')>0)
    ORDER BY st.season_id`);
  const reports = db.prepare(`SELECT h.season_id,h.percentile FROM honor_scouting_reports h
    JOIN honor_season_completions c ON c.season_id=h.season_id
    JOIN seasons s ON s.id=h.season_id JOIN leagues l ON l.id=s.league_id
    WHERE h.player_id=? AND h.recorded_at<=? AND c.recorded_at<=? AND l.competition_kind='ordinary'
      AND h.recorded_at=(SELECT max(n.recorded_at) FROM honor_scouting_reports n
        WHERE n.season_id=h.season_id AND n.player_id=h.player_id AND n.recorded_at<=?)
    ORDER BY h.season_id`);
  const awardYears = db.prepare(`SELECT c.recorded_at AS at FROM season_awards a
    JOIN honor_season_completions c ON c.season_id=a.season_id
    JOIN seasons s ON s.id=a.season_id JOIN leagues l ON l.id=s.league_id
    WHERE a.recipient_type='player' AND a.recipient_id=? AND c.recorded_at<=? AND l.competition_kind='ordinary'
    UNION ALL SELECT cutoff FROM world_honors WHERE player_id=? AND cutoff<=?`);
  const year = new Intl.DateTimeFormat('en', { timeZone: zone, year: 'numeric' });
  const evidence = candidates.flatMap<HallCandidate>(({ id }) => {
    const playing = seasons.all(id, cutoff, cutoff, cutoff).map((s) => String(s.season_id));
    if (playing.length < hallPolicy.minimumSeasons) return [];
    const ready = reports
      .all(id, cutoff, cutoff, cutoff)
      .filter((r) => playing.includes(String(r.season_id)))
      .map((r) => ({ seasonId: String(r.season_id), percentile: Number(r.percentile) }));
    const years = [
      ...new Set(awardYears.all(id, cutoff, id, cutoff).map((r) => year.format(Number(r.at)))),
    ].sort();
    if (ready.length < hallPolicy.minimumReports)
      return [
        { playerId: String(id), seasons: playing, reports: ready, years, score: null, mean: null },
      ];
    const mean = ready.reduce((n, r) => n + Number(r.percentile), 0) / ready.length;
    const score =
      hallPolicy.weights.career * mean +
      hallPolicy.weights.longevity *
        100 *
        Math.min(1, playing.length / hallPolicy.longevitySeasons) +
      hallPolicy.weights.honors * 100 * Math.min(1, years.length / hallPolicy.honorYears);
    return [{ playerId: String(id), seasons: playing, reports: ready, years, score, mean }];
  });
  const precision = scoutingValuation.tiePrecision;
  const ranked = evidence
    .filter((e) => e.score !== null && e.score >= hallPolicy.minimumScore)
    .sort(
      (a, b) =>
        Math.round(b.score! * precision) - Math.round(a.score! * precision) ||
        Math.round(b.mean! * precision) - Math.round(a.mean! * precision) ||
        a.playerId.localeCompare(b.playerId),
    );
  return {
    evidence,
    inducted: ranked.slice(0, hallPolicy.maximumInductees).map((e) => e.playerId),
  };
}
