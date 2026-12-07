import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';

const url = `http://127.0.0.1:${process.env.PORT ?? '3000'}/api/health`;
const deadline = Date.now() + 15_000;
let ready = false;

while (!ready && Date.now() < deadline) {
  const signal = globalThis.AbortSignal.timeout(250);
  const response = await globalThis.fetch(url, { signal }).catch(() => undefined);
  const health = await response?.json().catch(() => undefined);
  ready = response?.ok === true && health?.status === 'ok';
  if (!ready) await delay(75);
}

if (!ready) throw new Error(`The development API did not become ready at ${url}.`);
