import type { DatabaseSync } from 'node:sqlite';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { tuningForNewGame } from '#data/simulation/season-engine';
import { callupHotForm } from '#simulation/differentiation/manager-form';
import { readSeasonManager } from '#server/baseball/league/managers/assignments';
import type { ManagerStrategyTuning } from '#models/league/manager-strategy';

export function applyCallupForm(
  db: DatabaseSync,
  operationKey: string,
  playerId: string,
  from: string,
  to: string,
) {
  db.prepare('DELETE FROM manager_callup_forms WHERE player_id=?').run(playerId);
  if (
    !db
      .prepare(
        'SELECT 1 FROM club_farm_links WHERE farm_team_id=? AND parent_team_id=? AND active=1',
      )
      .get(from, to)
  )
    return;
  const season = db
    .prepare(
      `SELECT s.id,s.seed,s.engine,s.tuning_profile FROM seasons s
    JOIN season_clubs c ON c.season_id=s.id WHERE c.team_id=? AND s.schedule_published=1
    ORDER BY s.number DESC LIMIT 1`,
    )
    .get(to);
  if (!season) return;
  const profile =
    leagueTuningProfiles[tuningForNewGame(Number(season.engine), String(season.tuning_profile))];
  const tuning = (profile.managerStrategy as ManagerStrategyTuning | undefined)?.form;
  if (!tuning || !profile.differentiation?.modifiers) return;
  const manager = readSeasonManager(db, String(season.id), to);
  if (!manager?.traits) return;
  const reads = Number(
    db.prepare("SELECT player ->> '$.traits.reads' AS reads FROM players WHERE id=?").get(playerId)
      ?.reads ?? 0,
  );
  const modifier = callupHotForm(
    manager.traits,
    reads,
    Number(season.seed),
    `${operationKey}/${playerId}/manager-callup`,
    tuning,
  );
  if (modifier)
    db.prepare(
      `INSERT INTO manager_callup_forms(player_id,team_id,season_id,operation_key,modifier) VALUES(?,?,?,?,?)`,
    ).run(playerId, to, String(season.id), operationKey, JSON.stringify(modifier));
}
