import { inspect } from 'node:util';

interface WriteError {
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
  readonly code?: string;
  readonly statusCode?: number;
  readonly errcode?: number;
  readonly errstr?: string;
}

export type WriteReply = { ok: true } | { ok: false; error: WriteError };

export function serializeWriteError(value: unknown): WriteError {
  const fields =
    value && typeof value === 'object' ? (value as Partial<Record<keyof WriteError, unknown>>) : {};
  const name = typeof fields.name === 'string' ? fields.name : 'Error';
  const message =
    typeof fields.message === 'string' && fields.message !== '[object Object]'
      ? fields.message
      : typeof value === 'string'
        ? value
        : inspect(value, { customInspect: false, depth: 3, maxStringLength: 1000 });
  return {
    name,
    message,
    stack: typeof fields.stack === 'string' ? fields.stack : undefined,
    code: typeof fields.code === 'string' ? fields.code : undefined,
    statusCode: typeof fields.statusCode === 'number' ? fields.statusCode : undefined,
    errcode: typeof fields.errcode === 'number' ? fields.errcode : undefined,
    errstr: typeof fields.errstr === 'string' ? fields.errstr : undefined,
  };
}

export function restoreWriteError(error: WriteError): Error {
  const { stack, ...fields } = error;
  const restored = Object.assign(new Error(fields.message), fields);
  if (stack) restored.stack = stack;
  return restored;
}
