import { generatedManagerTraits } from '#server/baseball/league/managers/strategy/traits';
import { generatedManagerQuirks } from '#server/baseball/league/managers/quirks';
import { readManagedManager } from '#server/application/management/managers/editor';
import type { HostPlayback } from '#server/baseball/league/running/host-playback';
import { randomInt, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { requireSession } from './auth.ts';
import { defaultArtwork } from '#server/application/management/portraits';
import { rosterPlayerName } from '#server/world/seeding/players/localized-player-names';
import { randomFor } from '#helpers/generation/selection';

export function registerManagerManagement(
  app: FastifyInstance,
  db: DatabaseSync,
  host: HostPlayback,
) {
  app.get('/api/manage/managers', (req) => {
    requireSession(db, req, true);
    return {
      managers: db
        .prepare(
          `SELECT m.id,m.name,m.quirks,(SELECT t.name FROM season_managers a JOIN seasons s ON s.id=a.season_id
            JOIN teams t ON t.id=a.team_id LEFT JOIN season_playoffs p ON p.season_id=s.id
            WHERE a.manager_id=m.id AND s.schedule_published=1 AND p.champion_team_id IS NULL
              AND s.number=(SELECT max(current.number) FROM seasons current WHERE current.league_id=s.league_id AND current.schedule_published=1)
            ORDER BY s.number DESC LIMIT 1) AS club FROM managers m ORDER BY m.name,m.id`,
        )
        .all()
        .map(({ quirks, ...manager }) => ({
          ...manager,
          quirks:
            quirks == null
              ? generatedManagerQuirks(String(manager.id))
              : JSON.parse(String(quirks)),
        })),
    };
  });
  app.get<{ Params: { id: string } }>('/api/manage/managers/:id', (req) => {
    requireSession(db, req, true);
    return readManagedManager(db, req.params.id);
  });
  app.put<{ Params: { id: string } }>('/api/manage/managers/:id', async (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeEntityCrud({
      kind: 'manager',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
  app.post('/api/manage/managers', async (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeEntityCrud({
      kind: 'manager-create',
      actor: account.username,
      id: '',
      input: req.body,
    });
  });
  app.get('/api/manage/managers/preview', (req) => {
    requireSession(db, req, true);
    const name = rosterPlayerName(randomFor(randomInt(0, 2 ** 32), 'manager-preview'));
    const id = randomUUID();
    return {
      firstName: name.firstName,
      lastName: name.lastName,
      manager: {
        id,
        name: `${name.firstName} ${name.lastName}`,
        revision: 0,
        portrait: defaultArtwork(id, 'en-US').recipe,
        ageLines: 1,
        quirks: [],
        traits: generatedManagerTraits(id),
      },
    };
  });
}
