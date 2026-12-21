const leagueDurations = {
  LEAGUE_PITCH_MS: { fallback: 2000, maximum: 60_000 },
  LEAGUE_SLATE_PAUSE_MS: { fallback: 30_000, maximum: 3_600_000 },
} as const;

export function configuredLeagueDuration(key: keyof typeof leagueDurations): number {
  const { fallback, maximum } = leagueDurations[key];
  const value = Number(process.env[key] ?? fallback);
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum)
    throw new Error(`${key} must be an integer between 0 and ${maximum}.`);
  return value;
}
