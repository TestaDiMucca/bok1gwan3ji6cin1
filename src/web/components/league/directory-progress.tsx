import { Trophy } from 'lucide-react';
import { RichTooltip } from '#components/ui/menu-controls';
import { leagueCopy as copy } from '#copy/en/league';
import { playoffCopy } from '#copy/en/playoffs';
import type { LeagueDirectoryCompletion } from '#models/league/league';

export function DirectoryProgress({ completion }: { completion: LeagueDirectoryCompletion }) {
  if (completion.kind === 'complete')
    return (
      <RichTooltip
        label={copy.directorySeasonComplete}
        content={copy.directorySeasonComplete}
        tooltipClassName="league-directory-progress-tooltip"
      >
        <span
          className="league-directory-progress"
          tabIndex={0}
          role="img"
          aria-label={copy.directorySeasonComplete}
        >
          <Trophy size={18} aria-hidden="true" />
        </span>
      </RichTooltip>
    );

  const played = completion.kind === 'regular' ? completion.played : completion.completedRounds;
  const total = completion.kind === 'regular' ? completion.total : completion.totalRounds;
  const label =
    completion.kind === 'regular'
      ? copy.directoryGamesProgress(played, total)
      : copy.directoryRoundsProgress(playoffCopy.rounds[completion.round], played, total);
  return (
    <RichTooltip
      label={label}
      content={label}
      tooltipClassName="league-directory-progress-tooltip"
    >
      <span
        className="league-directory-progress"
        tabIndex={0}
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={played}
      >
        <span className="league-directory-progress-track" aria-hidden="true">
          <span style={{ width: `${total ? (played / total) * 100 : 0}%` }} />
        </span>
      </span>
    </RichTooltip>
  );
}
