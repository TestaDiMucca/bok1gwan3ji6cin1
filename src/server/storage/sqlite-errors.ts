export function isSqliteBusy(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const fields = error as { code?: unknown; errcode?: unknown; message?: unknown };
  const code = Number(fields.errcode);
  return (
    (Number.isInteger(code) && (code & 0xff) >= 5 && (code & 0xff) <= 6) ||
    fields.code === 'SQLITE_BUSY' ||
    fields.code === 'SQLITE_LOCKED' ||
    (typeof fields.message === 'string' && /database is (?:locked|busy)/i.test(fields.message))
  );
}
