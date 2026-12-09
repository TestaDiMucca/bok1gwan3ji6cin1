/** Resolve once when creating a calendar; published seasons retain their saved zone. */
export function hostTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
