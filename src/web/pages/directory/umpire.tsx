import { useCallback } from 'react';
import { Link, useParams } from 'react-router';
import { readUmpire } from '#api/league';
import { leaguePath } from '#api/league-path';
import { PageHeader, PageLayout } from '#components/layout/page';
import { ProfileBio } from '#components/layout/profile-bio';
import { DeferredPortrait } from '#components/portraits/deferred-portrait';
import { EntityAdminTitle } from '#components/management/entity-admin-menu';
import { ReadError } from '#components/league/read-error';
import { UmpireScoreHead, UmpireScoreValues } from '#components/league/umpire-scorecards';
import { LoadingStatus } from '#components/ui/loading-status';
import { usePollingRead } from '#hooks/use-polling-read';
import { umpireCopy as copy } from '#copy/en/umpires';
import type { PublicUmpireProfile } from '#models/umpire';

export function UmpirePage() {
  const { id = '' } = useParams();
  const read = useCallback((signal: AbortSignal) => readUmpire(id, signal), [id]);
  const { result, retry } = usePollingRead(read, 30_000, true);
  return (
    <PageLayout className="league-page">
      {result.status === 'loading' && <LoadingStatus>{copy.loading}</LoadingStatus>}
      {result.status === 'error' && <ReadError message={copy.failed} retry={retry} />}
      {result.status === 'ready' &&
        (result.value ? <UmpireContent umpire={result.value} /> : <h1>{copy.missing}</h1>)}
    </PageLayout>
  );
}

function UmpireContent({ umpire }: { umpire: PublicUmpireProfile }) {
  return (
    <>
      <PageHeader>
        <EntityAdminTitle
          entity={umpire.chief}
          editTo={`/manage/characters/umpires/${encodeURIComponent(umpire.id)}`}
        >
          <h1>{umpire.chief}</h1>
        </EntityAdminTitle>
        <div className="portrait-identity player-profile-portrait">
          <DeferredPortrait
            recipe={umpire.portrait}
            civilian={{ extended: true, body: 'civic/clothes/umpire.svg' }}
          />
          <ProfileBio
            label={copy.umpire}
            affiliation={[
              [copy.league, <Link to={leaguePath(umpire.league.id)}>{umpire.league.name}</Link>],
            ]}
            fields={[[copy.umpire, copy.chief]]}
          />
        </div>
      </PageHeader>
      <div className="league-sections">
        {umpire.career.games ? (
          <>
            <section className="league-panel">
              <h2 className="league-section-title">{copy.career}</h2>
              <div className="table-scroll">
                <table className="league-roster">
                  <UmpireScoreHead first={copy.games} />
                  <tbody>
                    <tr>
                      <th scope="row">{umpire.career.games}</th>
                      <UmpireScoreValues card={umpire.career.card} />
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
            <section className="league-panel">
              <h2 className="league-section-title">{copy.seasons}</h2>
              <div className="table-scroll">
                <table className="league-roster">
                  <UmpireScoreHead first={[copy.season, copy.phase, copy.games]} />
                  <tbody>
                    {umpire.seasons.map(({ number, name, phase, games, card }) => (
                      <tr key={number + '/' + phase}>
                        <th scope="row">
                          <Link to={leaguePath(umpire.league.id, `/other?season=${number}`)}>
                            {name}
                          </Link>
                        </th>
                        <td>{copy[phase]}</td>
                        <td>{games}</td>
                        <UmpireScoreValues card={card} />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        ) : (
          <section className="league-panel">
            <p>{copy.noRatings}</p>
          </section>
        )}
      </div>
    </>
  );
}
