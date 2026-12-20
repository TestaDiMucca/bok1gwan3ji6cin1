import { useCallback } from 'react';
import { Link, useParams } from 'react-router';
import type { CoachProfile } from '#models/league/coach';
import { readCoaching } from '#api/coaching';
import { usePollingRead } from '#hooks/use-polling-read';
import { PageHeader, PageLayout } from '#components/layout/page';
import { ReadError } from '#components/league/read-error';
import { LoadingStatus } from '#components/ui/loading-status';
import { DeferredPortrait as PlayerPortrait } from '#components/portraits/deferred-portrait';
import { EntityAdminTitle } from '#components/management/entity-admin-menu';
import { coachCopy as copy } from '#copy/en/coaches';

export function CoachPage() {
  const { id = '' } = useParams();
  const read = useCallback(
    (signal: AbortSignal) =>
      readCoaching<CoachProfile>('coaches/' + encodeURIComponent(id), signal),
    [id],
  );
  const { result, retry } = usePollingRead(read, 30000, true);
  return (
    <PageLayout className="league-page">
      {result.status === 'loading' && <LoadingStatus>Loading coach…</LoadingStatus>}
      {result.status === 'error' && (
        <ReadError message="Coach profile could not be loaded." retry={retry} />
      )}
      {result.status === 'ready' &&
        (result.value ? (
          <>
            <PageHeader>
              <EntityAdminTitle
                entity={result.value.name}
                editTo={'/manage/coaches/' + encodeURIComponent(id)}
              >
                <h1>{result.value.name}</h1>
              </EntityAdminTitle>
              <div className="portrait-identity player-profile-portrait">
                <PlayerPortrait recipe={result.value.portrait} ageLines={result.value.ageLines} />
              </div>
            </PageHeader>
            <section className="league-panel">
              <h2>{copy.assignments}</h2>
              {result.value.sourcePlayerId && (
                <Link to={'/player/' + encodeURIComponent(result.value.sourcePlayerId)}>
                  {copy.source}
                </Link>
              )}
              <ul className="management-list">
                {result.value.assignments.map((a, i) => (
                  <li key={i}>
                    <Link to={'/teams/' + encodeURIComponent(a.teamId)}>{a.teamName}</Link> ·{' '}
                    {copy[a.role]}
                    {a.endedAt === null && <span className="management-subtext"> · Current</span>}
                  </li>
                ))}
              </ul>
            </section>
          </>
        ) : (
          <h1>Coach not found</h1>
        ))}
    </PageLayout>
  );
}
