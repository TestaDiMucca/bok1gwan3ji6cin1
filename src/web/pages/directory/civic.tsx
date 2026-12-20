import { useCallback, useEffect } from 'react';
import { Link, useParams } from 'react-router';
import { worldFetch } from '#api/world-scope';
import type { PublicCivicFigure } from '#models/world/civic';
import { usePollingRead } from '#hooks/use-polling-read';
import { BreadcrumbPageHeader, PageLayout } from '#components/layout/page';
import { ProfileBio } from '#components/layout/profile-bio';
import { EntityAdminTitle } from '#components/management/entity-admin-menu';
import { civicFigurePath } from '#components/management/worlds/world-management-navigation';
import { ReadError } from '#components/league/read-error';
import { LoadingStatus } from '#components/ui/loading-status';
import { CivicPortrait } from '#components/civic/civic-portrait';
import { civicCopy as copy } from '#copy/en/civic';
import { playerCopy } from '#copy/en/players';
import { cityCopy } from '#copy/en/cities';
import { leagueCopy } from '#copy/en/league';
import type { InterestOption } from '#models/world-enrichment';
import '#styles/civic.css';
import '#styles/league.css';

async function readInterests(signal: AbortSignal): Promise<InterestOption[]> {
  const response = await worldFetch('/api/interests', { signal });
  if (!response.ok) throw new Error(copy.interestsFailed);
  return response.json();
}

export function CivicPage() {
  const { id = '' } = useParams();
  const read = useCallback(
    async (signal: AbortSignal): Promise<PublicCivicFigure | null> => {
      const response = await worldFetch(`/api/civic/${encodeURIComponent(id)}`, { signal });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(copy.missing);
      return response.json();
    },
    [id],
  );
  const { result, retry } = usePollingRead(read, 30000, true);
  const interests = usePollingRead(readInterests, null);
  const interestCatalog = interests.result.status === 'ready' ? interests.result.value : null;
  const figure = result.status === 'ready' ? result.value : null;
  useEffect(() => {
    if (figure) document.title = leagueCopy.pageTitle(figure.name);
  }, [figure]);
  return (
    <PageLayout className="league-page">
      {result.status === 'loading' && <LoadingStatus>{copy.profile}</LoadingStatus>}
      {result.status === 'error' && <ReadError message={copy.missing} retry={retry} />}
      {result.status === 'ready' && !figure && <h1>{copy.missing}</h1>}
      {figure && (
        <>
          <BreadcrumbPageHeader
            links={[
              { href: '/world', label: cityCopy.world },
              { href: '/world?tab=civic', label: copy.title },
            ]}
            current={figure.name}
          >
            <EntityAdminTitle entity={figure.name} editTo={civicFigurePath(figure.id)}>
              <h1>{figure.name}</h1>
            </EntityAdminTitle>
          </BreadcrumbPageHeader>
          <div className="league-sections">
            <section className="league-panel civic-profile">
              <CivicPortrait
                recipe={figure.portrait}
                gender={figure.gender}
                label={copy.portrait}
              />
              <ProfileBio
                label={copy.profile}
                affiliation={[
                  [
                    copy.hometown,
                    <Link to={`/cities/${encodeURIComponent(figure.hometown.id)}`}>
                      {figure.hometown.name}
                    </Link>,
                  ],
                ]}
                fields={[
                  [copy.gender, copy.genders[figure.gender]],
                  [copy.influence, copy.influenceLevels[figure.influenceLevel]],
                  ...(figure.sourcePlayerId
                    ? [
                        [
                          playerCopy.sourcePlayer,
                          <Link to={`/player/${encodeURIComponent(figure.sourcePlayerId)}`}>
                            {playerCopy.sourcePlayer}
                          </Link>,
                        ] as const,
                      ]
                    : []),
                ]}
              />
            </section>
            {figure.interests.length > 0 && (
              <section className="league-panel">
                <h2>{copy.profileInterests}</h2>
                {interests.result.status === 'error' ? (
                  <ReadError message={copy.interestsFailed} retry={interests.retry} />
                ) : interests.result.status === 'loading' ? (
                  <LoadingStatus>{copy.profileInterests}</LoadingStatus>
                ) : (
                  <p>
                    {figure.interests
                      .map((id) => interestCatalog?.find((interest) => interest.id === id)?.name)
                      .filter(Boolean)
                      .join(', ')}
                  </p>
                )}
              </section>
            )}
            {figure.favorites.length > 0 && (
              <section className="league-panel">
                <h2>{copy.favorites}</h2>
                <ul>
                  {figure.favorites.map(({ id, name }) => (
                    <li key={id}>
                      <Link to={`/player/${encodeURIComponent(id)}`}>{name}</Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </>
      )}
    </PageLayout>
  );
}
