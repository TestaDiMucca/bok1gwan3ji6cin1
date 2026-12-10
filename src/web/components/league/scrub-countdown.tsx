import { LeagueStatus } from './league-labels.tsx';
import { readScrub } from '#api/scrub';
import { usePollingRead } from '#hooks/use-polling-read';
import { scrubCopy as copy } from '#copy/en/scrub';
export function ScrubCountdown() {
  const { result } = usePollingRead(readScrub, 1000);
  const value = result.status === 'ready' ? result.value : null;
  if (!value) return null;
  if (value.game?.snapshot.status === 'playing')
    return (
      <p>
        <strong>{copy.nowPlaying}</strong> · <LeagueStatus state="live" />
      </p>
    );
  if (value.missingPlayers > 0) return <p>{copy.noGamesScheduled}</p>;
  return (
    <p>
      {value.nextAt === undefined ? (
        copy.disabled
      ) : (
        <strong>{copy.nextIn(Math.max(0, Math.ceil((value.nextAt - value.now) / 1000)))}</strong>
      )}
    </p>
  );
}
