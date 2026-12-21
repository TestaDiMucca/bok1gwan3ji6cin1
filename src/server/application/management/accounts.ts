import {
  accountDatabase,
  grantCreatedEditor,
  mayEditWorld,
} from '#server/world/lifecycle/account-ownership';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { AccountRole, AccountSummary, EditorSession } from '#models/management';
import { inTransaction } from '#server/infrastructure/storage/database';
import { conflict, invalid, missing, validateText } from './errors.ts';

const cookie = 'baseball_session';
const sessionLife = 12 * 60 * 60 * 1000;
const columns =
  'id, username, password_hash AS passwordHash, role, revision, disabled, must_change AS mustChange';
export type AccountRow = Omit<AccountSummary, 'disabled' | 'mustChange'> & {
  disabled: number;
  mustChange: number;
  passwordHash: string;
};

export function activity(db: DatabaseSync, actor: string, action: string, subject: string) {
  db.prepare('INSERT INTO management_activity(actor, action, subject, at) VALUES (?,?,?,?)').run(
    actor,
    action,
    subject,
    Date.now(),
  );
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function accountByName(db: DatabaseSync, username: string): AccountRow | undefined {
  db = accountDatabase(db);
  return db.prepare(`SELECT ${columns} FROM accounts WHERE username=?`).get(username) as
    AccountRow | undefined;
}

function publicAccount({
  id,
  username,
  role,
  revision,
  disabled,
  mustChange,
}: AccountRow): AccountSummary {
  return {
    id,
    username,
    role,
    revision,
    disabled: Boolean(disabled),
    mustChange: Boolean(mustChange),
  };
}

export function createSession(db: DatabaseSync, account: AccountRow) {
  db = accountDatabase(db);
  const token = randomBytes(32).toString('hex');
  db.prepare('DELETE FROM account_sessions WHERE expires_at<=?').run(Date.now());
  db.prepare('INSERT INTO account_sessions VALUES (?,?,?)').run(
    digest(token),
    account.id,
    Date.now() + sessionLife,
  );
  return token;
}

export function sessionToken(header: string | undefined): string | undefined {
  return header?.match(/(?:^|;\s*)baseball_session=([0-9a-f]{64})(?:;|$)/)?.[1];
}

export function sessionCookie(token: string | undefined, secure: boolean) {
  return `${cookie}=${token ?? ''}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${token ? sessionLife / 1000 : 0}${secure ? '; Secure' : ''}`;
}

export function currentSession(
  db: DatabaseSync,
  token: string | undefined,
): EditorSession | undefined {
  if (!token) return;
  const world = db;
  db = accountDatabase(db);
  const account = db
    .prepare(
      `SELECT ${columns} FROM accounts WHERE disabled=0 AND id=(
    SELECT account_id FROM account_sessions WHERE digest=? AND expires_at>?
  )`,
    )
    .get(digest(token), Date.now()) as AccountRow | undefined;
  return (
    account && {
      account: publicAccount(account),
      csrf: digest(`baseball-csrf:${token}`),
      canEditWorld: mayEditWorld(world, account.id, account.role),
    }
  );
}

export function revokeSession(db: DatabaseSync, token: string) {
  db = accountDatabase(db);
  db.prepare('DELETE FROM account_sessions WHERE digest=?').run(digest(token));
}

export function listAccounts(db: DatabaseSync) {
  db = accountDatabase(db);
  return (
    db.prepare(`SELECT ${columns} FROM accounts ORDER BY username`).all() as unknown as AccountRow[]
  ).map(publicAccount);
}

export function addAccount(db: DatabaseSync, username: string, role: AccountRole, hash: string) {
  const world = db;
  db = accountDatabase(db);
  const create = () => {
    if (accountByName(db, username)) conflict('That username is already in use.');
    db.prepare('INSERT INTO accounts (id, username, password_hash, role) VALUES (?,?,?,?)').run(
      randomUUID(),
      username,
      hash,
      role,
    );
    const saved = accountByName(db, username)!;
    if (role === 'editor') grantCreatedEditor(world, saved.id);
    return saved;
  };
  return db.isTransaction ? create() : inTransaction(db, create);
}

export function bootstrapAccount(db: DatabaseSync, hash: string) {
  db = accountDatabase(db);
  return inTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM accounts LIMIT 1').get())
      conflict('The first account is already set up.');
    return addAccount(db, 'admin', 'admin', hash);
  });
}

export function updateAccount(
  db: DatabaseSync,
  id: string,
  revision: unknown,
  update: { disabled?: boolean; role?: AccountRole; hash?: string; temporary?: boolean },
) {
  const world = db;
  db = accountDatabase(db);
  return inTransaction(db, () => {
    const old = db.prepare(`SELECT ${columns} FROM accounts WHERE id=?`).get(id) as
      AccountRow | undefined;
    if (!old) missing('Account not found.');
    if (old.revision !== revision) conflict();
    const disabled = update.disabled ?? Boolean(old.disabled);
    const role = update.role ?? old.role;
    if (disabled || role !== 'admin') ensureAdminRemains(db, old);
    db.prepare(
      'UPDATE accounts SET disabled=?, role=?, password_hash=?, must_change=?, revision=revision+1 WHERE id=?',
    ).run(
      Number(disabled),
      role,
      update.hash ?? old.passwordHash,
      update.hash ? Number(update.temporary ?? false) : old.mustChange,
      id,
    );
    if (role === 'editor' && old.role === 'admin') grantCreatedEditor(world, id);
    db.prepare('DELETE FROM account_sessions WHERE account_id=?').run(id);
    return accountByName(db, old.username)!;
  });
}

function ensureAdminRemains(db: DatabaseSync, account: AccountRow) {
  if (
    account.role === 'admin' &&
    !account.disabled &&
    !db
      .prepare("SELECT 1 FROM accounts WHERE id<>? AND role='admin' AND disabled=0 LIMIT 1")
      .get(account.id)
  )
    conflict('Keep at least one active admin.');
}

export function username(value: unknown): string {
  const normalized = validateText(value, 'username', 48).toLowerCase();
  if (!/^[a-z0-9][a-z0-9_.-]{1,47}$/.test(normalized))
    invalid('Use 2–48 letters, numbers, dots, underscores or hyphens.');
  return normalized;
}

export function accountRole(value: unknown): AccountRole {
  if (value !== 'editor' && value !== 'admin') invalid('Choose editor or admin.');
  return value;
}
