import { leagueCopy as copy } from '#copy/en/league';
import type { SeasonRecord } from '#models/league/league-stats';

export function TeamRecord({ record }: { record?: SeasonRecord }) {
  return (
    record && <span className="league-record">{copy.recordLabel(record.wins, record.losses)}</span>
  );
}

export function LeagueStatus({ state }: { state: keyof typeof copy.progress }) {
  return (
    <span className="league-status" data-state={state}>
      {copy.progress[state]}
    </span>
  );
}
