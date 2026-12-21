import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { LeagueBatter, LeaguePitcher } from '#models/league/league';
import { randomFor } from '#helpers/generation/selection';
import { activeManagerSupply } from './career.ts';
import { generatedManagerTraits } from '#server/baseball/league/managers/strategy/traits';
import { generatedManagerQuirks } from '#server/baseball/league/managers/quirks';
import { defaultArtwork, readableCivicPortrait } from '#server/application/management/portraits';
import { civicPortraitPool } from '#data/portraits/civilian';
import { seedFigure } from '#server/world/civic/travel';
import { civicDay } from '#server/world/civic/calendar';
import { civicMonth, removeCivicFigure } from '#server/world/civic/lifecycle';
import { updateCivicFavorites } from '#server/world/civic/favorites';
import { initializePlayerCivicFavorites } from '#server/world/civic/player-favorites';
import { readCities } from '#server/world/cities/repository';
import { rosterPlayerName } from '#server/world/seeding/players/localized-player-names';
import { createManagedManager } from '#server/application/management/managers/create';

function managerDemand(db: DatabaseSync) {
  const { available, reserve, vacancies } = activeManagerSupply(db);
  return available < reserve + vacancies;
}

function careerEvidence(db: DatabaseSync, id: string) {
  const seasons = db
    .prepare(
      `SELECT DISTINCT s.id FROM stats_player_totals st JOIN seasons s ON s.id=st.season_id
    JOIN leagues l ON l.id=s.league_id WHERE st.player_id=? AND st.phase='regular' AND l.competition_kind='ordinary'`,
    )
    .all(id);
  const reports = db
    .prepare(
      `SELECT e.season_id AS id,json_extract(e.public_report,'$.total.percentile') AS percentile
    FROM scouting_evaluations e JOIN seasons s ON s.id=e.season_id JOIN leagues l ON l.id=s.league_id
    JOIN season_playoffs p ON p.season_id=s.id AND p.champion_team_id IS NOT NULL
    WHERE e.player_id=? AND l.competition_kind='ordinary' AND json_extract(e.public_report,'$.total.status')='ready'
      AND json_type(e.public_report,'$.total.percentile') IN ('integer','real')
      AND EXISTS(SELECT 1 FROM stats_player_totals st WHERE st.player_id=e.player_id AND st.season_id=s.id AND st.phase='regular')
    ORDER BY e.season_id`,
    )
    .all(id);
  const mean = reports.length
    ? reports.reduce((sum, row) => sum + Number(row.percentile), 0) / reports.length
    : null;
  return { seasons: seasons.length, reports: reports.map(({ id }) => String(id)), mean, policy: 1 };
}

function personalPortrait(player: LeagueBatter | LeaguePitcher, id: string) {
  const gender: 'F' | 'M' = player.gender === 'F' ? 'F' : 'M';
  return {
    gender,
    portrait:
      player.portrait?.recipe ?? defaultArtwork(id, 'en-US', civicPortraitPool(gender)).recipe,
  };
}

/** Use recorded fielding outs to weight mixed positions across a career. */
export function careerPositionWeights(db: DatabaseSync, id: string) {
  const rows = db
    .prepare(
      `WITH boxes AS (
    SELECT r.box_score -> '$.home' AS box FROM stats_player_totals st
    JOIN seasons s ON s.id=st.season_id JOIN leagues l ON l.id=s.league_id
    JOIN scheduled_games g ON g.season_id=st.season_id AND g.home_team_id=st.team_id AND g.phase=st.phase
    JOIN league_game_results r ON r.game_id=g.id JOIN stats_receipts receipt ON receipt.game_id=g.id
    WHERE st.player_id=$id AND st.phase='regular' AND l.competition_kind='ordinary' AND r.counts_stats=1
    UNION ALL
    SELECT r.box_score -> '$.away' FROM stats_player_totals st
    JOIN seasons s ON s.id=st.season_id JOIN leagues l ON l.id=s.league_id
    JOIN scheduled_games g ON coalesce(g.away_season_id,g.season_id)=st.season_id
      AND g.away_team_id=st.team_id AND g.phase=st.phase
    JOIN league_game_results r ON r.game_id=g.id JOIN stats_receipts receipt ON receipt.game_id=g.id
    WHERE st.player_id=$id AND st.phase='regular' AND l.competition_kind='ordinary' AND r.counts_stats=1
  ) SELECT f.value ->> '$.position' AS position,sum(coalesce(f.value ->> '$.outs',0)) AS outs
    FROM boxes,json_each(boxes.box,'$.fielding') f WHERE f.value ->> '$.playerId'=$id
    GROUP BY position`,
    )
    .all({ $id: id });
  const total = rows.reduce((sum, row) => sum + Number(row.outs), 0);
  return total ? Number(rows.find((row) => row.position === 'C')?.outs ?? 0) / total : 0;
}

function makeManager(
  db: DatabaseSync,
  id: string,
  player: LeagueBatter | LeaguePitcher,
  portrait?: object,
  name?: string,
) {
  const managerId = randomUUID();
  const traits = { ...generatedManagerTraits(managerId) };
  const catcher = careerPositionWeights(db, id);
  const seasons = Number(
    db
      .prepare(
        `SELECT count(DISTINCT st.season_id) AS n FROM stats_player_totals st
    JOIN seasons s ON s.id=st.season_id JOIN leagues l ON l.id=s.league_id
    WHERE st.player_id=? AND st.phase='regular' AND l.competition_kind='ordinary'`,
      )
      .get(id)?.n ?? 0,
  );
  const experience = Math.min(1, seasons / 10);
  traits.tactics = Math.min(1, traits.tactics + 0.15 * catcher);
  traits.staffManagement = Math.min(1, traits.staffManagement + 0.1 * catcher + 0.05 * experience);
  const personal = personalPortrait(player, id);
  db.prepare(
    `INSERT INTO managers(id,name,portrait,age_lines,traits,quirks,source_player_id) VALUES(?,?,?,?,?,?,?)`,
  ).run(
    managerId,
    name ?? player.name,
    JSON.stringify(portrait ?? { ...personal.portrait, pool: civicPortraitPool(personal.gender) }),
    2,
    JSON.stringify(traits),
    JSON.stringify(generatedManagerQuirks(managerId)),
    id,
  );
  return managerId;
}

/** A retired person can start at most one new career. Run within the retirement transaction. */
export function transitionRetiredPlayer(db: DatabaseSync, id: string, now: number) {
  if (
    !db.prepare('SELECT aging_enabled FROM world_settings WHERE id=1').get()?.aging_enabled ||
    db.prepare('SELECT 1 FROM player_career_links WHERE player_id=?').get(id)
  )
    return;
  const row = db
    .prepare('SELECT player FROM players WHERE id=? AND retired=1 AND public_known=1')
    .get(id);
  if (!row) return;
  const player = JSON.parse(String(row.player)) as LeagueBatter | LeaguePitcher;
  const evidence = careerEvidence(db, id);
  const save = db.prepare(
    'INSERT INTO player_career_links(player_id,career,evidence) VALUES(?,?,?)',
  );
  if (evidence.reports.length >= 5 && evidence.mean !== null && evidence.mean >= 90) {
    const count = Number(db.prepare('SELECT count(*) AS n FROM civic_figures').get()!.n);
    const maximum = Number(
      db.prepare('SELECT civic_max FROM world_settings WHERE id=1').get()!.civic_max,
    );
    const cities = readCities(db).sort((a, b) => a.id.localeCompare(b.id));
    if (count < maximum && cities.length) {
      const homeId =
        player.birthplace?.kind === 'city' ? player.birthplace.cityId : player.hometown;
      const city = cities.find(({ id: cityId }) => cityId === homeId) ?? cities[0]!;
      const figureId = `civic-player-${id}`;
      seedFigure(db, 0, figureId, city, civicDay(now));
      const { gender, portrait } = personalPortrait(player, id);
      const civicPortrait = readableCivicPortrait(gender, portrait);
      const influence = Math.round(67 + (evidence.mean - 90) * 3.3);
      const [y, m, d] = civicDay(now).split('-').map(Number) as [number, number, number];
      const end = new Date(Date.UTC(y, m - 1 + 3, 1));
      const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
      end.setUTCDate(Math.min(d, last));
      db.prepare(
        `UPDATE civic_figures SET name=?,gender=?,interests=?,portrait=?,influence=?,source_player_id=?,
        locked=?,protected_until=? WHERE id=?`,
      ).run(
        player.name,
        gender,
        JSON.stringify(player.interests ?? []),
        JSON.stringify(civicPortrait),
        influence,
        id,
        Number(evidence.seasons > 7),
        end.toISOString().slice(0, 10),
        figureId,
      );
      save.run(id, 'civic', JSON.stringify(evidence));
      updateCivicFavorites(db);
      initializePlayerCivicFavorites(db, [id]);
      return;
    }
    save.run(id, 'retired', JSON.stringify(evidence));
    return;
  }
  if (managerDemand(db) && randomFor(0, `career/manager/${id}`)() < 0.15) {
    makeManager(db, id, player);
    save.run(id, 'manager', JSON.stringify(evidence));
  } else save.run(id, 'retired', JSON.stringify(evidence));
}

/** Give an unstarred former player first consideration when a manager is needed. */
export function convertCivicManager(db: DatabaseSync, now: number) {
  if (
    !db.prepare('SELECT aging_enabled FROM world_settings WHERE id=1').get()?.aging_enabled ||
    !managerDemand(db)
  )
    return undefined;
  const figures = db
    .prepare(
      `SELECT f.id,f.name,f.portrait,f.source_player_id,p.player FROM civic_figures f
    JOIN players p ON p.id=f.source_player_id WHERE f.starred=0
    AND NOT EXISTS(SELECT 1 FROM managers m WHERE m.source_player_id=p.id) ORDER BY f.id`,
    )
    .all();
  for (const figure of figures) {
    const id = String(figure.source_player_id);
    if (randomFor(0, `career/civic-manager/${id}/${civicMonth(now)}`)() >= 0.15) continue;
    const player = JSON.parse(String(figure.player)) as LeagueBatter | LeaguePitcher;
    const manager = makeManager(
      db,
      id,
      player,
      JSON.parse(String(figure.portrait)),
      String(figure.name),
    );
    db.prepare("UPDATE player_career_links SET career='manager' WHERE player_id=?").run(id);
    removeCivicFigure(db, String(figure.id), now, false);
    return manager;
  }
  return undefined;
}

/** Fill known vacancies and keep a reserve without blocking a season on a shortage. */
export function replenishManagers(db: DatabaseSync, now: number, vacancies: number) {
  const supply = activeManagerSupply(db);
  const needed = Math.min(100, Math.max(0, supply.reserve + vacancies - supply.available));
  for (let index = 0; index < needed; index++) {
    if (convertCivicManager(db, now)) continue;
    const random = randomFor(0, `manager/supply/${civicMonth(now)}/${supply.available + index}`);
    createManagedManager(db, { name: rosterPlayerName(random).name });
  }
}
