import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { invalid } from './errors.ts';

export function validPassword(value: unknown): string {
  if (typeof value !== 'string' || value.length < 12 || value.length > 128)
    invalid('Use a password with 12–128 characters.');
  return value;
}

function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 ** 2 }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt);
  return `${salt}:${key.toString('hex')}`;
}

export async function matchesPassword(password: string, hash?: string): Promise<boolean> {
  const [salt, hex] = hash?.split(':') ?? ['absent-account', '0'.repeat(64)];
  const candidate = await derive(password, salt);
  return timingSafeEqual(candidate, Buffer.from(hex, 'hex')) && hash !== undefined;
}
