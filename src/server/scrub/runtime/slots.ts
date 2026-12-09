import type { ScrubSettings } from '#models/scrub';

const day = 86_400_000;
const cache = new Map<string, number | undefined>();
function formatter(zone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}
function wallAt(format: Intl.DateTimeFormat, at: number) {
  const p = Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
export function localDate(at: number, zone: string) {
  return wallAt(formatter(zone), at).slice(0, 10);
}
function shiftDate(date: string, days: number) {
  return new Date(Date.parse(date) + days * day).toISOString().slice(0, 10);
}

/** First occurrence for a repeated time; first valid minute after a clock gap. */
export function slotAt(date: string, time: string, zone: string): number | undefined {
  const key = `${zone}/${date}/${time}`;
  if (cache.has(key)) return cache.get(key);
  const format = formatter(zone),
    target = `${date}T${time}`,
    wall = Date.parse(`${target}:00Z`);
  const offsets = new Set<number>();
  for (let delta = -day; delta <= day; delta += day / 4) {
    const at = wall + delta;
    offsets.add(Date.parse(`${wallAt(format, at)}:00Z`) - at);
  }
  const matches = [...offsets]
    .map((offset) => wall - offset)
    .filter((at) => wallAt(format, at) === target);
  const result = matches.length ? Math.min(...matches) : afterGap(format, date, target, wall);
  if (cache.size >= 32) cache.delete(cache.keys().next().value!);
  cache.set(key, result);
  return result;
}
function afterGap(format: Intl.DateTimeFormat, date: string, target: string, wall: number) {
  for (let at = wall - day; at <= wall + day; at += 60_000) {
    const local = wallAt(format, at);
    if (local.slice(0, 10) === date && local >= target) return at;
  }
  return undefined;
}
export function latestSlot(settings: ScrubSettings, now: number) {
  if (!settings.enabled) return undefined;
  const today = localDate(now, settings.timeZone);
  for (let days = 0; days > -3; days--) {
    const date = shiftDate(today, days),
      at = slotAt(date, settings.time, settings.timeZone);
    if (at === undefined || at > now) continue;
    if (at <= settings.effectiveFrom || (settings.lastDate && date <= settings.lastDate))
      return undefined;
    return { date, at };
  }
  return undefined;
}
export function nextSlot(settings: ScrubSettings, now: number): number | undefined {
  if (!settings.enabled) return undefined;
  const today = localDate(now, settings.timeZone);
  for (let days = 0; days < 4; days++) {
    const date = shiftDate(today, days),
      at = slotAt(date, settings.time, settings.timeZone);
    if (
      at !== undefined &&
      at > Math.max(now, settings.effectiveFrom) &&
      (!settings.lastDate || date > settings.lastDate)
    )
      return at;
  }
  return undefined;
}
