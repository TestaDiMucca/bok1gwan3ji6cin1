import { inspect } from 'node:util';
import {
  CheckpointMismatchError,
  ManagementError,
  WorldMapValidationError,
} from '#errors/custom-errors';
import type { WorldMapErrorPreview } from '#models/world-map';

interface WriteError {
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
  readonly code?: string;
  readonly statusCode?: number;
  readonly errcode?: number;
  readonly errstr?: string;
  readonly preview?: WorldMapErrorPreview;
  readonly fields?: Record<string, string>;
  readonly gameId?: string;
}

export type WriteReply = { ok: true; value?: unknown } | { ok: false; error: WriteError };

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
    preview: value instanceof WorldMapValidationError ? value.preview : undefined,
    fields: value instanceof ManagementError ? value.fields : undefined,
    gameId: value instanceof CheckpointMismatchError ? value.gameId : undefined,
  };
}

export function restoreWriteError(error: WriteError): Error {
  if (error.gameId !== undefined) return new CheckpointMismatchError(error.gameId);
  if (error.preview) return new WorldMapValidationError(error.message, error.preview);
  if (error.statusCode !== undefined) {
    const restored = new ManagementError(error.statusCode, error.message, error.fields);
    if (error.stack) restored.stack = error.stack;
    return restored;
  }
  const { stack, ...fields } = error;
  const restored = Object.assign(new Error(fields.message), fields);
  if (stack) restored.stack = stack;
  return restored;
}
