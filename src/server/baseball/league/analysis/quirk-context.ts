import type { DatabaseSync } from 'node:sqlite';
import type { ExhibitionFixture, ExhibitionTeam, Player } from '#models/exhibition';
import type { NewQuirkTuning } from '#data/differentiation/new-quirk-tuning';
import { quirkStrength } from '#simulation/differentiation/quirks';
import { civicDay } from '#server/world/civic/calendar';

/** Freeze situational effects with the game so later visits and reports cannot change a replay. */
export function freezeQuirkContext(
  db: DatabaseSync,
  fixture: ExhibitionFixture,
  seasonId: string,
  awaySeasonId: string,
  at: number,
  tuning?: NewQuirkTuning,
): ExhibitionFixture {
  const city = fixture.parkContext?.cityId;
  if (!tuning || !fixture.differentiation?.quirks || !fixture.differentiation.modifiers)
    return fixture;
  const visits = new Map<string, number>();
  const figures = new Map<string, Set<string>>();
  if (city)
    for (const row of db
      .prepare(
        `SELECT DISTINCT f.id,f.gender FROM civic_visits v
      JOIN civic_figures f ON f.id=v.figure_id WHERE v.city_id=? AND v.arrival<=?
      AND (v.departure IS NULL OR v.departure>?)`,
      )
      .all(city, civicDay(at), civicDay(at))) {
      const gender = String(row.gender);
      const group = figures.get(gender) ?? new Set<string>();
      group.add(String(row.id));
      figures.set(gender, group);
    }
  if (city)
    for (const row of db
      .prepare(
        `SELECT f.player_id,f.affinity FROM player_civic_favorites f
    JOIN civic_visits v ON v.figure_id=f.figure_id
    WHERE v.city_id=? AND v.arrival<=? AND (v.departure IS NULL OR v.departure>?)`,
      )
      .all(city, civicDay(at), civicDay(at))) {
      const id = String(row.player_id);
      visits.set(id, Math.max(visits.get(id) ?? 0, Number(row.affinity)));
    }
  const applyTeam = (team: ExhibitionTeam, season: string): ExhibitionTeam => {
    const teammates = [
      ...new Map(
        [
          ...team.lineup,
          team.startingPitcher,
          ...(team.available?.bench ?? []),
          ...(team.available?.relief ?? []),
        ].map((player) => [player.id, player]),
      ).values(),
    ];
    const apply = <T extends Player>(player: T): T => {
      const effects: import('#models/differentiation').TemporaryModifier[] = [];
      const over = quirkStrength(player, 'overconfident');
      if (over) {
        const grade = db
          .prepare(
            `SELECT e.grade FROM scouting_evaluations e
          JOIN seasons previous ON previous.id=e.season_id
          WHERE e.player_id=? AND previous.id<>? AND previous.schedule_published=1 AND e.games>0
          AND coalesce(previous.started_at,previous.published_at) < ? AND NOT EXISTS (
            SELECT 1 FROM season_schedule g LEFT JOIN league_game_results r ON r.game_id=g.id
            WHERE g.calendar_season_id=previous.id AND g.phase='regular' AND r.game_id IS NULL
          ) ORDER BY coalesce(previous.started_at,previous.published_at) DESC,previous.number DESC,previous.id DESC LIMIT 1`,
          )
          .get(player.id, season, at);
        if (grade?.grade === 'A')
          effects.push({
            source: 'context',
            kind: 'cold',
            magnitude: tuning.overconfidentCold * over,
            remainingInnings: fixture.rules.regulationInnings + 100,
          });
      }
      const affinity = Math.min(1, (visits.get(player.id) ?? 0) / 12);
      const civic =
        (quirkStrength(player, 'flaunter') - quirkStrength(player, 'distracted')) * affinity;
      if (civic)
        effects.push({
          source: 'civic',
          kind: civic > 0 ? 'hot' : 'cold',
          magnitude: Math.abs(civic) * tuning.civicEffect,
          remainingInnings: fixture.rules.regulationInnings + 100,
        });
      const opposite = player.gender === 'F' ? 'M' : player.gender === 'M' ? 'F' : undefined;
      const count = opposite ? (figures.get(opposite)?.size ?? 0) : 0;
      const composure = Math.max(0, Math.min(1, ((player.traits?.composure ?? 0) + 1) / 2));
      const different = opposite
        ? teammates.filter((other) => other.id !== player.id && other.gender === opposite).length
        : 0;
      const lust =
        Math.min(
          tuning.lustfulMaximum,
          count * tuning.lustfulPerFigure + different * tuning.lustfulPerTeammate,
        ) *
        quirkStrength(player, 'lustful') *
        (1 - composure);
      if (lust)
        effects.push({
          source: 'civic',
          kind: 'cold',
          magnitude: lust,
          remainingInnings: fixture.rules.regulationInnings + 100,
        });
      return effects.length
        ? { ...player, modifiers: [...(player.modifiers ?? []), ...effects] }
        : player;
    };
    return {
      ...team,
      lineup: team.lineup.map(apply),
      startingPitcher: apply(team.startingPitcher),
      ...(team.available && {
        available: {
          bench: team.available.bench.map(apply),
          relief: team.available.relief.map(apply),
        },
      }),
    };
  };
  return {
    ...fixture,
    away: applyTeam(fixture.away, awaySeasonId),
    home: applyTeam(fixture.home, seasonId),
  };
}
