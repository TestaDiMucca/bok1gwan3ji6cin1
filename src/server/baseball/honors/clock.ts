import type { DatabaseSync } from 'node:sqlite';
import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';

function localParts(at: number, zone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(at);
  const value = (key: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === key)?.value);
  return [
    value('year'),
    value('month'),
    value('day'),
    value('hour'),
    value('minute'),
    value('second'),
  ];
}

function midnight(year: number, month: number, zone: string) {
  const desired = Date.UTC(year, month - 1, 1);
  let at = desired;
  for (let i = 0; i < 4; i++) {
    const [y, m, d, h, min, s] = localParts(at, zone);
    const difference = desired - Date.UTC(y, m - 1, d, h, min, s);
    if (!difference) break;
    at += difference;
  }
  return at;
}

/** The world clock follows the host zone. Boundaries are local January and July midnights. */
export function nextHonorBoundary(at: number, zone: string) {
  const [year, month] = localParts(at, zone);
  return month < 7 ? midnight(year, 7, zone) : midnight(year + 1, 1, zone);
}

export function honorClock(db: DatabaseSync, now: number) {
  const existing = db.prepare('SELECT * FROM world_honor_clock WHERE id=1').get();
  if (existing)
    return {
      zone: String(existing.zone),
      start: Number(existing.window_start),
      cutoff: Number(existing.next_cutoff),
    };
  const zone = hostTimeZone();
  const start = nextHonorBoundary(now, zone);
  const cutoff = nextHonorBoundary(start, zone);
  db.prepare('INSERT INTO world_honor_clock VALUES(1,?,?,?,?)').run(zone, now, start, cutoff);
  return { zone, start, cutoff };
}
