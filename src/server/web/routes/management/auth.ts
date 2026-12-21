import { accountDatabase, mayEditWorld } from '#server/world/lifecycle/account-ownership';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { EditorSession } from '#models/management';
import {
  accountByName,
  accountRole,
  activity,
  addAccount,
  bootstrapAccount,
  createSession,
  currentSession,
  listAccounts,
  revokeSession,
  sessionCookie,
  sessionToken,
  updateAccount,
  username,
} from '#server/application/management/accounts';
import { ManagementError } from '#errors/custom-errors';
import { invalid, object } from '#server/application/management/errors';
import { hashPassword, matchesPassword, validPassword } from '#server/application/management/passwords';
import type { HostPlayback } from '#server/baseball/league/running/host-playback';

export function requireSession(
  db: DatabaseSync,
  req: FastifyRequest,
  admin = false,
  changingPassword = false,
): EditorSession {
  const session = currentSession(db, sessionToken(req.headers.cookie));
  if (!session) throw new ManagementError(401, 'Sign in to continue.');
  if (!changingPassword && !mayEditWorld(db, session.account.id, session.account.role))
    throw new ManagementError(403, 'You do not have editor access to this world.');
  if (admin && session.account.role !== 'admin')
    throw new ManagementError(403, 'Admin access is required.');
  if (session.account.mustChange && !changingPassword)
    throw new ManagementError(403, 'Change your password before editing.');
  if (req.method !== 'GET' && (req.headers['x-csrf-token'] !== session.csrf || !sameOrigin(req))) {
    throw new ManagementError(403, 'Invalid request origin or session token.');
  }
  return session;
}

export function canViewAdminGameDetails(db: DatabaseSync, req: FastifyRequest): boolean {
  const session = currentSession(db, sessionToken(req.headers.cookie));
  return Boolean(
    session?.canEditWorld && session.account.role === 'admin' && !session.account.mustChange,
  );
}

function sameOrigin(req: FastifyRequest) {
  return (
    typeof req.headers.host === 'string' &&
    req.headers.origin === `${req.protocol}://${req.headers.host}`
  );
}

function loopback(req: FastifyRequest) {
  const address = req.raw.socket.remoteAddress ?? req.ip;
  return (
    /^(127\.[0-9.]+|::1|::ffff:127\.[0-9.]+)$/.test(address) &&
    /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(req.headers.host ?? '') &&
    ![
      'forwarded',
      'x-forwarded-for',
      'x-forwarded-host',
      'x-forwarded-proto',
      'x-real-ip',
      'via',
      'x-baseball-proxy',
    ].some((header) => req.headers[header] !== undefined)
  );
}

function sendSession(db: DatabaseSync, reply: FastifyReply, req: FastifyRequest, token: string) {
  return reply
    .header('Set-Cookie', sessionCookie(token, req.protocol === 'https'))
    .send(currentSession(db, token));
}

const authentication = new WeakMap<
  DatabaseSync,
  { attempted: Map<string, { count: number; expires: number }>; hashing: number }
>();
function authenticationState(db: DatabaseSync) {
  const owner = accountDatabase(db);
  let state = authentication.get(owner);
  if (!state) {
    state = { attempted: new Map(), hashing: 0 };
    authentication.set(owner, state);
  }
  return state;
}

export function registerEditorAuth(
  app: FastifyInstance,
  db: DatabaseSync,
  directBootstrap: boolean,
  host?: HostPlayback,
) {
  const state = authenticationState(db);
  const recordActivity = async (actor: string, action: string, subject: string) => {
    if (host) await host.writeActivity(actor, action, subject);
    else activity(db, actor, action, subject);
  };
  app.get(
    '/api/manage/session',
    (req) => currentSession(db, sessionToken(req.headers.cookie)) ?? null,
  );
  app.post('/api/manage/sign-in', async (req, reply) => {
    const credentials = object(req.body);
    const name = username(credentials.username);
    const password = credentials.password;
    if (!sameOrigin(req)) throw new ManagementError(403, 'Sign in from this site.');
    if (typeof password !== 'string' || password.length > 128) invalid('Enter your password.');
    if (state.hashing >= 2) throw new ManagementError(429, 'Try signing in again shortly.');
    throttle(state.attempted, req.ip);
    state.hashing++;
    try {
      const account = await authenticate(db, req, directBootstrap, name, password);
      await recordActivity(name, 'Sign in', name);
      return sendSession(db, reply, req, createSession(db, account));
    } finally {
      state.hashing--;
    }
  });
  app.post('/api/manage/sign-out', (req, reply) => {
    requireSession(db, req, false, true);
    revokeSession(db, sessionToken(req.headers.cookie)!);
    return reply
      .header('Set-Cookie', sessionCookie(undefined, req.protocol === 'https'))
      .code(204)
      .send();
  });
  app.post('/api/manage/password', async (req, reply) => {
    const { account } = requireSession(db, req, false, true);
    const hash = await hashPassword(validPassword(object(req.body).password));
    const changed = updateAccount(db, account.id, account.revision, { hash });
    await recordActivity(account.username, 'Changed password', account.username);
    return sendSession(db, reply, req, createSession(db, changed));
  });
  registerAccounts(app, db, recordActivity);
}

function throttle(attempted: Map<string, { count: number; expires: number }>, ip: string) {
  const now = Date.now();
  for (const [address, entry] of attempted) if (entry.expires <= now) attempted.delete(address);
  const attempt = attempted.get(ip) ?? { count: 0, expires: now + 60_000 };
  if (attempt.count >= 8 || attempted.size >= 1024)
    throw new ManagementError(429, 'Wait a minute before signing in again.');
  attempt.count++;
  attempted.set(ip, attempt);
}

async function authenticate(
  db: DatabaseSync,
  req: FastifyRequest,
  direct: boolean,
  name: string,
  password: string,
) {
  const account = accountByName(db, name);
  const initial = name === 'admin' && password === 'beisbol';
  if (initial && (!direct || !loopback(req)))
    throw new ManagementError(403, 'Set up the first admin directly on the host.');
  if (initial && !account && !accountDatabase(db).prepare('SELECT 1 FROM accounts LIMIT 1').get()) {
    return bootstrapAccount(db, await hashPassword(password));
  }
  const matched = await matchesPassword(password, account?.passwordHash);
  if (!account || account.disabled || !matched)
    throw new ManagementError(401, 'Username or password is incorrect.');
  // Check again after the asynchronous hash so a concurrent reset cannot revive an old session.
  const latest = accountByName(db, name);
  if (!latest || latest.revision !== account.revision)
    throw new ManagementError(401, 'Sign in again.');
  return latest;
}

function registerAccounts(
  app: FastifyInstance,
  db: DatabaseSync,
  recordActivity: (actor: string, action: string, subject: string) => Promise<void>,
) {
  app.get('/api/manage/accounts', (req) => {
    requireSession(db, req, true);
    return {
      accounts: listAccounts(db),
      activity: db.prepare('SELECT * FROM management_activity ORDER BY id DESC LIMIT 50').all(),
    };
  });
  app.post('/api/manage/accounts', async (req, reply) => {
    const { account } = requireSession(db, req, true);
    const body = object(req.body);
    const name = username(body.username);
    const role = accountRole(body.role);
    const hash = await hashPassword(validPassword(body.password));
    requireSession(db, req, true);
    addAccount(db, name, role, hash);
    await recordActivity(account.username, 'Created account', name);
    return reply.code(201).send({ username: name });
  });
  app.put<{ Params: { id: string } }>('/api/manage/accounts/:id', async (req) => {
    const { account } = requireSession(db, req, true);
    const body = object(req.body);
    if (typeof body.disabled !== 'boolean') invalid('Specify whether the account is disabled.');
    const hash =
      body.password === undefined ? undefined : await hashPassword(validPassword(body.password));
    requireSession(db, req, true);
    const changed = updateAccount(db, req.params.id, body.revision, {
      disabled: body.disabled,
      role: accountRole(body.role),
      hash,
      temporary: true,
    });
    await recordActivity(account.username, 'Updated account', changed.username);
    return { username: changed.username };
  });
}
