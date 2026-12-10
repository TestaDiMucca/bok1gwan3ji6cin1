import { generatedManagerTraits } from '#server/league/managers/strategy/traits';
import { readManagedManager, saveManagedManager } from '#server/management/managers/editor';
import { randomInt, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { requireSession } from './auth.ts';
import { object, validateText } from '#server/management/errors';
import { inTransaction } from '#server/storage/database';
import { defaultArtwork } from '#server/management/portraits';
import { rosterPlayerName } from '#server/seeding/players/localized-player-names';
import { randomFor } from '#helpers/generation/selection';
import { activity } from '#server/management/accounts';

export function registerManagerManagement(app: FastifyInstance, db: DatabaseSync) {
  app.get('/api/manage/managers', (req) => {
    requireSession(db, req, true);
    return {
      managers: db
        .prepare(
          `SELECT m.id,m.name,(SELECT t.name FROM season_managers a JOIN seasons s ON s.id=a.season_id
            JOIN teams t ON t.id=a.team_id LEFT JOIN season_playoffs p ON p.season_id=s.id
            WHERE a.manager_id=m.id AND s.schedule_published=1 AND p.champion_team_id IS NULL
              AND s.number=(SELECT max(current.number) FROM seasons current WHERE current.league_id=s.league_id AND current.schedule_published=1)
            ORDER BY s.number DESC LIMIT 1) AS club FROM managers m ORDER BY m.name,m.id`,
        )
        .all(),
    };
  });
  app.get<{ Params: { id: string } }>('/api/manage/managers/:id', (req) => {
    requireSession(db, req, true);
    return readManagedManager(db, req.params.id);
  });
  app.put<{ Params: { id: string } }>('/api/manage/managers/:id', (req) => {
    const { account } = requireSession(db, req, true);
    const saved = saveManagedManager(db, req.params.id, req.body);
    activity(db, account.username, 'Edited manager', req.params.id);
    return saved;
  });
  app.post('/api/manage/managers', (req) => {
    const { account } = requireSession(db, req, true);
    const input = object(req.body);
    const name =
      input.name === undefined
        ? validateText(input.firstName, 'first name', 60) +
          ' ' +
          validateText(input.lastName, 'last name', 60)
        : validateText(input.name, 'manager name');
    return inTransaction(db, () => {
      const id = randomUUID();
      const artwork = defaultArtwork(id, 'en-US');
      db.prepare('INSERT INTO managers(id,name,portrait,age_lines,traits) VALUES(?,?,?,?,?)').run(
        id,
        name,
        JSON.stringify(artwork.recipe),
        1,
        JSON.stringify(generatedManagerTraits(id)),
      );
      if (input.portrait !== undefined || input.traits !== undefined)
        saveManagedManager(db, id, { ...readManagedManager(db, id), ...input, name, revision: 0 });
      activity(db, account.username, 'Created manager', id);
      return readManagedManager(db, id);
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
