import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { HostPlayback } from '#server/baseball/league/running/host-playback';
import { readCoach } from '#server/baseball/coaching/staff';
import { previewManagedCoach } from '#server/baseball/coaching/editor';
import { requireSession } from './auth.ts';
import { disciplineHistory } from '#server/baseball/discipline/history';

export function registerCoachManagement(
  app: FastifyInstance,
  db: DatabaseSync,
  host: HostPlayback,
) {
  app.get('/api/manage/coaches/preview', (req) => {
    requireSession(db, req, true);
    return previewManagedCoach();
  });
  app.get('/api/manage/coaches', (req) => {
    requireSession(db, req, true);
    const coaches = db
      .prepare('SELECT id FROM coaches ORDER BY name,id')
      .all()
      .map((r) => readCoach(db, String(r.id))!);
    const slots = db
      .prepare(
        `SELECT s.id AS seasonId,c.team_id AS teamId,t.name AS teamName,
      roles.role,a.coach_id AS coachId FROM season_clubs c JOIN seasons s ON s.id=c.season_id
      JOIN leagues l ON l.id=s.league_id JOIN teams t ON t.id=c.team_id
      LEFT JOIN season_playoffs p ON p.season_id=s.id
      JOIN (SELECT 'bench' role UNION ALL SELECT 'batting' UNION ALL SELECT 'pitching') roles
      LEFT JOIN coach_assignments a ON a.season_id=s.id AND a.team_id=c.team_id AND a.role=roles.role AND a.ended_at IS NULL
      WHERE l.competition_kind='ordinary' AND s.schedule_published=1 AND p.champion_team_id IS NULL
        AND s.number=(SELECT max(number) FROM seasons WHERE league_id=s.league_id AND schedule_published=1)
      ORDER BY t.name,c.team_id,roles.role`,
      )
      .all();
    return { coaches, slots };
  });
  app.post('/api/manage/coaches/assign', async (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeEntityCrud({
      kind: 'coach-assign',
      actor: account.username,
      id: '',
      input: req.body,
    });
  });
  app.post('/api/manage/coaches', async (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeEntityCrud({
      kind: 'coach-create',
      actor: account.username,
      id: '',
      input: req.body,
    });
  });
  app.put<{ Params: { id: string } }>('/api/manage/coaches/:id', async (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeEntityCrud({
      kind: 'coach',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
  app.get<{ Params: { id: string } }>('/api/manage/coaches/:id', (req) => {
    requireSession(db, req, true);
    const coach = readCoach(db, req.params.id);
    if (!coach) throw Object.assign(new Error('Coach not found.'), { statusCode: 404 });
    return { ...coach, disciplineHistory: disciplineHistory(db, 'coach', coach.id, true) };
  });
}
