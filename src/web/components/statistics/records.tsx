import { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router';
import { worldFetch } from '#api/world-scope';
import { leaguePath, teamPath } from '#api/league-path';
import { boxScoreTeamLink } from '#helpers/game-box-score-link';
import { usePollingRead } from '#hooks/use-polling-read';
import { SelectField, FilterBar } from '#components/ui/controls';
import { LoadingStatus } from '#components/ui/loading-status';
import { statsCopy as copy } from '#copy/en/statistics';
import {
  recordGroups,
  type RecordGroup,
  type RecordKind,
  type RecordLeader,
  type RecordResponse,
  type RecordTier,
} from '#models/records';
import type { GamePhase } from '#models/league/league';
import { IdentityMark } from '#components/portraits/appearance';
import { ecosystemLabels, isLeagueEcosystem, leagueEcosystems } from '#models/league/ecosystem';
import { governanceCopy } from '#copy/en/governance';

const most = new Set<RecordKind>([
  'inningRuns',
  'teamWins',
  'teamLosses',
  'teamRuns',
  'teamRunsAllowed',
  'awards',
  'championships',
  'grandSlams',
  'fourHitGames',
  'hits',
  'homeRuns',
  'rbi',
  'battingStrikeouts',
  'pitchingStrikeouts',
  'outs',
  'appearances',
  'gameHomeRuns',
  'gameRuns',
  'gameHits',
  'gameStrikeouts',
  'gameSteals',
  'gameErrors',
]);

export function Records() {
  const [params, setParams] = useSearchParams();
  const tier: RecordTier =
    params.get('tier') === 'earth' ? 'earth' : params.get('tier') === 'moon' ? 'moon' : 'sun';
  const phase: GamePhase = params.get('recordPhase') === 'postseason' ? 'postseason' : 'regular';
  const selectedEcosystem = params.get('recordEcosystem');
  const ecosystem = isLeagueEcosystem(selectedEcosystem) ? selectedEcosystem : 'men';
  const read = useCallback(
    async (signal: AbortSignal): Promise<RecordResponse> => {
      const response = await worldFetch(
        `/api/stats/records?${new URLSearchParams({ tier, phase, ecosystem })}`,
        { signal },
      );
      if (!response.ok) throw new Error('Records request failed.');
      return response.json();
    },
    [tier, phase, ecosystem],
  );
  const { result, retry } = usePollingRead(read, 30000, true);
  function select(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.set(key, value);
    setParams(next);
  }
  const leaders = new Map(
    (result.status === 'ready' && result.value?.status === 'ready' ? result.value.records : [])
      .filter(({ kind, value }) => value > 0 && (!most.has(kind) || value > 1))
      .map((entry) => [entry.kind, entry]),
  );
  return (
    <div className="league-sections">
      <FilterBar>
        <SelectField
          label={governanceCopy.ecosystem}
          value={ecosystem}
          onChange={(e) => select('recordEcosystem', e.target.value)}
        >
          {leagueEcosystems.map((e) => (
            <option key={e} value={e}>
              {ecosystemLabels[e]}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={copy.recordTier}
          value={tier}
          onChange={(e) => select('tier', e.target.value)}
        >
          {(['sun', 'earth', 'moon'] as const).map((t) => (
            <option key={t} value={t}>
              {copy.recordTiers[t]}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={copy.phase}
          value={phase}
          onChange={(e) => select('recordPhase', e.target.value)}
        >
          <option value="regular">{copy.regular}</option>
          <option value="postseason">{copy.postseason}</option>
        </SelectField>
      </FilterBar>
      {result.status === 'loading' ? (
        <LoadingStatus>{copy.loading}</LoadingStatus>
      ) : result.status === 'error' ? (
        <p role="alert">
          {copy.error} <button onClick={retry}>{copy.retry}</button>
        </p>
      ) : result.value?.status === 'preparing' ? (
        <LoadingStatus>{copy.preparing}</LoadingStatus>
      ) : leaders.size ? (
        (Object.keys(recordGroups) as RecordGroup[]).map((group) => {
          const entries = recordGroups[group].flatMap((kind) =>
            leaders.has(kind) ? [leaders.get(kind)!] : [],
          );
          return entries.length ? (
            <section className="league-panel" key={group} aria-labelledby={`records-${group}`}>
              <h2 className="league-section-title" id={`records-${group}`}>
                {copy.recordGroups[group]}
              </h2>
              <div className="table-scroll">
                <table className="league-roster">
                  <thead>
                    <tr>
                      <th scope="col">{copy.record}</th>
                      <th scope="col">{copy.recordHolder}</th>
                      <th scope="col">{copy.value}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entries.map((entry) => (
                      <RecordRow key={entry.kind} entry={entry} />
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null;
        })
      ) : (
        <p>{copy.noRecords}</p>
      )}
    </div>
  );
}

function RecordRow({ entry }: { entry: RecordLeader }) {
  const { subject, kind, value, leagueId, seasonName, seasonNumber } = entry;
  const id = encodeURIComponent(subject.id);
  const href =
    subject.type === 'player'
      ? `/player/${id}`
      : subject.type === 'team'
        ? teamPath(
            {
              id: subject.id,
              leagueId,
              seasonNumber: kind.startsWith('team') ? seasonNumber : undefined,
            },
            leagueId,
          )
        : boxScoreTeamLink(leaguePath(leagueId, `/games/${id}`), entry.teamId);
  const display = kind === 'outs' ? `${Math.floor(value / 3)}.${value % 3}` : value;
  return (
    <tr>
      <th scope="row">{copy.recordKinds[kind]}</th>
      <td>
        <span className="stats-record-holder">
          {subject.type !== 'player' && (
            <IdentityMark
              kind={subject.type === 'team' ? 'club' : 'league'}
              identity={entry.identity}
            />
          )}
          <Link to={href}>{subject.name}</Link>
        </span>
        {(kind.startsWith('team') ||
          Object.values(recordGroups.playerSeason).includes(
            kind as (typeof recordGroups.playerSeason)[number],
          )) &&
          seasonName && <small> · {seasonName}</small>}
      </td>
      <td>{display}</td>
    </tr>
  );
}
