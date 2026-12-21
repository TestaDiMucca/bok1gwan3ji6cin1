import type { ExhibitionSnapshot } from '#models/exhibition';
import { gamePitcher, gamePlayers } from '#helpers/game-players';

const neutral = 1;

function multiplier(value: number | undefined, max: number): number {
  return value === undefined || !Number.isFinite(value)
    ? neutral
    : Math.max(neutral, Math.min(max, value));
}

export function pitchDelay(
  pitchMs: number,
  snapshot: Extract<ExhibitionSnapshot, { status: 'playing' | 'final' }>,
): number {
  const { latest, position } = snapshot;
  if (!latest || pitchMs === 0) return pitchMs;
  if (position.batting !== latest.batting) return pitchMs * 4;
  if (latest.play) {
    const nextBatter = gamePlayers(snapshot[position.batting]).find(
      ({ id }) => id === position.batterId,
    );
    return pitchMs * 2 * multiplier(nextBatter?.battingProfile?.boxSetup, 1.25);
  }
  const fielding = position.batting === 'away' ? 'home' : 'away';
  const profile = gamePitcher(snapshot[fielding], position.fielders?.P).pitchingProfile;
  const stretch = position.bases.some(Boolean) ? multiplier(profile?.stretchPace, 1.2) : neutral;
  return pitchMs * Math.min(2, multiplier(profile?.pitchPace, 2) * stretch);
}
