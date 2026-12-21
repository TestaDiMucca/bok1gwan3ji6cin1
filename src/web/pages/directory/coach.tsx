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
import { ProfileBio } from '#components/layout/profile-bio';
import { ManagerTraitChart } from '#components/league/manager-trait-chart';
import { DisciplineHistory } from '#components/league/discipline-history';
import '#styles/league.css';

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
        (result.value ? <CoachContent coach={result.value} /> : <h1>Coach not found</h1>)}
    </PageLayout>
  );
}

function CoachContent({ coach }: { coach: CoachProfile }) {
  return (
    <>
      <PageHeader>
        <EntityAdminTitle
          entity={coach.name}
          editTo={'/manage/coaches/' + encodeURIComponent(coach.id)}
        >
          <h1>{coach.name}</h1>
        </EntityAdminTitle>
        <div className="portrait-identity player-profile-portrait">
          <PlayerPortrait recipe={coach.portrait} ageLines={coach.ageLines} />
          <ProfileBio
            label={copy.coach}
            affiliation={[]}
            fields={[
              [copy.age, coach.age],
              [copy.qualifications, coach.qualifications.map((role) => copy[role]).join(' · ')],
            ]}
          />
        </div>
      </PageHeader>
      <div className="league-sections">
        <section className="league-panel">
          <h2 className="league-section-title">{copy.traits}</h2>
          <ManagerTraitChart traits={coach.traits} label={copy.traitScale} />
        </section>
        <section className="league-panel">
          <h2>{copy.assignments}</h2>
          {coach.sourcePlayerId && (
            <Link to={'/player/' + encodeURIComponent(coach.sourcePlayerId)}>{copy.source}</Link>
          )}
          <ul className="management-list">
            {coach.assignments.map((a, i) => (
              <li key={i}>
                <Link to={'/teams/' + encodeURIComponent(a.teamId)}>{a.teamName}</Link> ·{' '}
                {copy[a.role]}
                {a.endedAt === null && <span className="management-subtext"> · Current</span>}
              </li>
            ))}
          </ul>
        </section>
        <DisciplineHistory entries={coach.disciplineHistory} />
      </div>
    </>
  );
}
