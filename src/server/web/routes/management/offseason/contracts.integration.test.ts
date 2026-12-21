import { expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { hashPassword } from '#server/application/management/passwords';

it('requires authentication and audits manual reserve release and assignment through the contract ledger', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'commissioner-contracts-'));
  let app: ReturnType<typeof buildApp> | undefined;
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 91, preset: 'short' });
    db.prepare(
      `INSERT INTO players(id,role,player,public_known) VALUES('free-agent-test','batter',?,1)`,
    ).run(
      JSON.stringify({
        id: 'free-agent-test',
        name: 'Free Agent',
        firstName: 'Free',
        lastName: 'Agent',
        position: 'C',
        bats: 'right',
        throws: 'right',
      }),
    );
    db.prepare(
      `INSERT INTO players(id,role,player,public_known) VALUES('hidden-free-agent','batter',?,0)`,
    ).run(JSON.stringify({ id: 'hidden-free-agent', name: 'Hidden Player' }));
    db.prepare(
      "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('admin','admin',?,'admin',0)",
    ).run(await hashPassword('commissioner contract test password'));
    app = buildApp({ dataDirectory: directory });
    const path = '/api/manage/teams/north-1/contracts';
    expect((await app.inject(path)).statusCode).toBe(401);
    const headers = { host: 'localhost:3000', origin: 'http://localhost:3000' };
    const login = await app.inject({
      method: 'POST',
      url: '/api/manage/sign-in',
      headers,
      payload: { username: 'admin', password: 'commissioner contract test password' },
    });
    const auth = {
      ...headers,
      cookie: String(login.headers['set-cookie']).split(';')[0],
      'x-csrf-token': login.json().csrf,
    };
    const options = await app.inject({ url: path, headers: auth });
    expect(options.statusCode).toBe(200);
    expect(options.json().unsigned.map(({ id }: { id: string }) => id)).toContain(
      'free-agent-test',
    );
    expect(options.json().unsigned.map(({ id }: { id: string }) => id)).not.toContain(
      'hidden-free-agent',
    );
    const reserve = options.json().releasable[0] as {
      id: string;
      playerRevision: number;
    };
    const released = await app.inject({
      method: 'POST',
      url: `${path}/release`,
      headers: auth,
      payload: {
        playerId: reserve.id,
        playerRevision: reserve.playerRevision,
        teamRevision: options.json().teamRevision,
        reason: 'Create a reserve roster opening',
        operationKey: 'release-reserve-1',
      },
    });
    expect(released.statusCode).toBe(200);
    expect(
      db.prepare('SELECT status FROM player_contracts WHERE player_id=?').get(reserve.id)?.status,
    ).toBe('released');
    const afterRelease = released.json();
    const signing = await app.inject({
      method: 'POST',
      url: `${path}/assign`,
      headers: auth,
      payload: {
        playerId: 'free-agent-test',
        playerRevision: 0,
        teamRevision: afterRelease.teamRevision,
        slot: afterRelease.availableSlots.batter[0],
        salary: 5,
        seasons: 1,
        reason: 'Fill a roster opening',
        operationKey: 'sign-free-agent-1',
      },
    });
    expect(signing.statusCode).toBe(200);
    const replay = await app.inject({
      method: 'POST',
      url: `${path}/assign`,
      headers: auth,
      payload: {
        playerId: 'free-agent-test',
        playerRevision: 0,
        teamRevision: afterRelease.teamRevision,
        slot: afterRelease.availableSlots.batter[0],
        salary: 5,
        seasons: 1,
        reason: 'Fill a roster opening',
        operationKey: 'sign-free-agent-1',
      },
    });
    expect(replay.statusCode).toBe(200);
    expect(
      db
        .prepare("SELECT count(*) AS n FROM player_contracts WHERE player_id='free-agent-test'")
        .get()!.n,
    ).toBe(1);
    expect(
      db.prepare("SELECT status FROM player_contracts WHERE player_id='free-agent-test'").get(),
    ).toMatchObject({ status: 'active' });
    expect(
      db.prepare("SELECT kind FROM offseason_transactions WHERE player_id='free-agent-test'").get()
        ?.kind,
    ).toBe('signing');
    expect(
      db
        .prepare(
          "SELECT count(*) AS n FROM management_activity WHERE subject IN (?, 'free-agent-test')",
        )
        .get(reserve.id)!.n,
    ).toBe(2);
    const stale = await app.inject({
      method: 'POST',
      url: `${path}/assign`,
      headers: auth,
      payload: {
        playerId: 'free-agent-test',
        playerRevision: 0,
        teamRevision: afterRelease.teamRevision,
        slot: 13,
        salary: 5,
        seasons: 1,
        reason: 'Stale assignment',
        operationKey: 'stale-signing-1',
      },
    });
    expect(stale.statusCode).toBe(409);
  } finally {
    await app?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
