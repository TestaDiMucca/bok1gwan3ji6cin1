export class ManagementError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function invalid(message: string): never {
  throw new ManagementError(400, message);
}

export function missing(message: string): never {
  throw new ManagementError(404, message);
}

export function conflict(
  message = 'This record has changed. Reload it before saving again.',
): never {
  throw new ManagementError(409, message);
}

export function validateText(value: unknown, field: string, limit = 120): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit)
    invalid(`Enter a valid ${field}.`);
  return value.trim();
}

export function validateZone(value: unknown): string {
  const zone = validateText(value, 'time zone');
  try {
    return new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return invalid('Enter an IANA time zone such as America/New_York.');
  }
}

export function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || !value || Array.isArray(value)) invalid('Expected a record.');
  return value as Record<string, unknown>;
}
