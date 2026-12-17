/** Shift a daily clock time by a timezone offset, wrapping at midnight. */
export function shiftRestTime(time: string | null, offset: number): string {
  if (!time || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return '';
  const [hours, minutes] = time.split(':').map(Number);
  const shifted = (((hours! * 60 + minutes! + offset) % 1440) + 1440) % 1440;
  return `${String(Math.floor(shifted / 60)).padStart(2, '0')}:${String(shifted % 60).padStart(2, '0')}`;
}
