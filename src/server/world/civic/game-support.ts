import type { DatabaseSync } from 'node:sqlite';
import type { TemporaryModifier } from '#models/differentiation';
import type { ExhibitionFixture, ExhibitionTeam, Player } from '#models/exhibition';
import { battingOrderIds, fieldersFor } from '#simulation/rules/assignments';
import { civicDay } from './calendar.ts';
import { civicInfluenceLevel } from './influence.ts';

const civicSupport = {
  // Scale the hot effect from the least influential supporter to the most influential.
  minimumStrength: 0.02,
  maximumStrength: 0.08,
  // Strengthen the score-based hot modifier at each higher influence tier.
  strengthMultiplier: { low: 1, medium: 1.25, high: 1.5 },
  // Set the number of opening innings the boost lasts at each influence level.
  innings: { low: 3, medium: 4, high: 5 },
} as const;

export function freezeCivicSupport(
  db: DatabaseSync,
  fixture: ExhibitionFixture,
  frozenAt: number,
  scheduledAt = frozenAt,
): ExhibitionFixture {
  const city = fixture.parkContext?.cityId;
  if (!city || !fixture.differentiation?.modifiers) return fixture;
  const supporters = db
    .prepare(
      `SELECT fav.player_id, f.influence, f.name
       FROM civic_visits v JOIN civic_figures f ON f.id=v.figure_id
       JOIN civic_favorites fav ON fav.figure_id=f.id
       WHERE v.city_id=? AND (v.departure IS NULL OR v.departure>?) AND v.arrival<=?
       UNION ALL
       SELECT fav.value, f.influence, f.name FROM civic_visit_evidence f,
       json_each(f.visits) v, json_each(f.favorites) fav
       WHERE ?<f.departed_at AND json_extract(v.value,'$.city')=? AND json_extract(v.value,'$.arrival')<=?
         AND (json_extract(v.value,'$.departure') IS NULL OR json_extract(v.value,'$.departure')>?)
       ORDER BY 2 DESC,3`,
    )
    .all(
      city,
      civicDay(frozenAt),
      civicDay(frozenAt),
      scheduledAt,
      city,
      civicDay(scheduledAt),
      civicDay(scheduledAt),
    );
  if (!supporters.length) return fixture;
  const boosts = new Map<string, TemporaryModifier>();
  for (const { player_id, influence, name } of supporters) {
    const id = String(player_id);
    if (!boosts.has(id)) boosts.set(id, boost(Number(influence), String(name)));
  }
  return {
    ...fixture,
    away: supportStarters(fixture.away, boosts),
    home: supportStarters(fixture.home, boosts),
  };
}

function boost(influence: number, civicSupporter: string): TemporaryModifier {
  const { minimumStrength, maximumStrength, strengthMultiplier, innings } = civicSupport;
  const level = civicInfluenceLevel(influence);
  return {
    source: 'civic',
    civicSupporter,
    kind: 'hot',
    magnitude:
      (minimumStrength + ((influence - 1) / 99) * (maximumStrength - minimumStrength)) *
      strengthMultiplier[level],
    remainingInnings: innings[level],
  };
}

function supportStarters(
  team: ExhibitionTeam,
  boosts: ReadonlyMap<string, TemporaryModifier>,
): ExhibitionTeam {
  const starters = new Set([
    ...battingOrderIds(team),
    ...Object.values(fieldersFor(team)),
    team.startingPitcher.id,
  ]);
  const apply = <T extends Player>(player: T): T => {
    const modifier = starters.has(player.id) ? boosts.get(player.id) : undefined;
    return modifier ? { ...player, modifiers: [...(player.modifiers ?? []), modifier] } : player;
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
}
