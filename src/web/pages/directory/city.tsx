import { CityEvents } from '#components/civic/city-events';
import { civicEconomyCopy } from '#copy/en/civic-economy';
import { CityCivicFigures } from '#components/civic/city-civic-figures';
import { railCopy } from '#copy/en/rail';
import { useCityLighting } from '#components/cities/city-lighting';
import { cityEconomyCopy } from '#copy/en/city-economy';
import { useCallback, useEffect } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router';
import { readCity } from '#api/cities';
import { PageLayout } from '#components/layout/page';
import { Breadcrumb } from '#components/navigation/breadcrumb';
import { ReadError } from '#components/league/read-error';
import { CitySkyline } from '#components/cities/city-skyline';
import { PlayerCardLink } from '#components/players/player-card';
import { TeamIdentity } from '#components/players/team-identity';
import { usePollingRead } from '#hooks/use-polling-read';
import { cityCopy as copy } from '#copy/en/cities';
import { managementCopy } from '#copy/en/management';
import { generationLocaleGroups } from '#models/generation-locales';
import { groupLocaleWeights } from '#helpers/generation/locale-groups';
import type { CityDetail } from '#models/world-enrichment';
import '#styles/cities.css';
import '#styles/league.css';
import { LoadingStatus } from '#components/ui/loading-status';
import { EntityAdminTitle } from '#components/management/entity-admin-menu';
import { CityHostBadge } from '#components/cities/city-host-badge';
import { CityBusinessList } from '#components/cities/city-business-list';
import { useCityBusinessRegeneration } from '#components/cities/city-regenerate';
import { AccordionGroup, AccordionSection } from '#components/ui/accordion';
export function CityPage() {
  const { id = '' } = useParams();
  const { hash } = useLocation();
  const [query] = useSearchParams();
  const page = Math.max(1, Number(query.get('page')) || 1);
  const read = useCallback((signal: AbortSignal) => readCity(id, page, signal), [id, page]);
  const { result, retry } = usePollingRead(read, 30000, true);
  const data = result.status === 'ready' ? result.value : null;
  const loadedCityId = data?.city.id;
  useEffect(() => {
    if (data) document.title = data.city.name;
  }, [data]);
  useEffect(() => {
    if (loadedCityId === id && hash === '#civic-figures')
      document.getElementById('civic-figures')?.scrollIntoView();
  }, [loadedCityId, hash, id]);
  return (
    <PageLayout className="league-page">
      {result.status === 'loading' && <LoadingStatus>{copy.loading}</LoadingStatus>}
      {result.status === 'error' && <ReadError message={copy.failed} retry={retry} />}
      {result.status === 'ready' &&
        (data ? <CityContent data={data} page={page} refresh={retry} /> : <h1>{copy.missing}</h1>)}
    </PageLayout>
  );
}
function CityContent({
  data,
  page,
  refresh,
}: {
  data: CityDetail;
  page: number;
  refresh: () => void;
}) {
  const { city, teams, parks, players, interests, civicEconomy } = data;
  const { lighting, control } = useCityLighting(data.timeZone);
  const regeneration = useCityBusinessRegeneration(city.id, refresh);
  const names = new Map(interests.map(({ id, name }) => [id, name]));
  const locales = groupLocaleWeights(city.localeWeights.weights).filter(({ weight }) => weight > 0);
  const total = locales.reduce((sum, { weight }) => sum + weight, 0);
  return (
    <>
      <Breadcrumb links={[{ href: '/world', label: copy.world }]} current={city.name} />
      {control}
      <header className="city-hero">
        <CitySkyline cityId={city.id} tier={city.tier} skyline={city.skyline} lighting={lighting} />
        <div className="city-title-card">
          <EntityAdminTitle
            editTo={`/manage/world/cities/${encodeURIComponent(city.id)}`}
            entity={city.name}
            actions={[regeneration.action]}
          >
            <h1>{city.name}</h1>
          </EntityAdminTitle>
          <p>
            {copy.classifications[city.tier]} · {city.regionName ?? city.region}
          </p>
          <dl className="city-stat-line">
            <div>
              <dt>{copy.population}</dt>
              <dd>{city.population.toLocaleString('en')}</dd>
            </div>
            <div>
              <dt>{copy.eligibility}</dt>
              <dd>
                <CityHostBadge tier={city.hostTier} />
              </dd>
            </div>
          </dl>
        </div>
      </header>
      {regeneration.status}
      <div className="city-cultural-panels">
        <section className="league-panel">
          <h2>{copy.scene}</h2>
          <ul className="city-scene-badges">
            {city.scene.map(({ id }) => (
              <li key={id}>{names.get(id) ?? id}</li>
            ))}
          </ul>
        </section>
        <section className="league-panel">
          <h2>{copy.localeMix}</h2>
          <ul className="city-locale-summary">
            {city.tier === 'topLevel' &&
            locales.length === generationLocaleGroups.length &&
            Math.max(...locales.map(({ weight }) => weight)) / total <= 0.25 ? (
              <li>
                {copy.allOver}
                <span>100%</span>
              </li>
            ) : (
              <>
                {locales.map(({ id, weight }) => (
                  <li key={id}>
                    {managementCopy.generationLocaleGroups[id]}{' '}
                    <span>{Math.round((weight / total) * 100)}%</span>
                  </li>
                ))}
              </>
            )}
          </ul>
        </section>
      </div>
      <div className="city-residents">
        <section className="league-panel" aria-labelledby="city-teams-heading">
          <h2 id="city-teams-heading">
            {copy.teams} <span className="city-count">{teams.length}</span>
          </h2>
          {teams.length ? (
            <ul className="city-team-list">
              {teams.map((team) => {
                const audience = civicEconomy?.audience[team.id] ?? 0;
                return (
                  <li key={team.id}>
                    <Link to={`/teams/${encodeURIComponent(team.id)}`}>
                      <TeamIdentity team={team} />
                    </Link>
                    {audience > 0 && (
                      <p className="city-player-affinity">
                        {civicEconomyCopy.railAudience(audience)}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p>{copy.noTeams}</p>
          )}
        </section>
        <section
          className="league-panel city-establishments"
          aria-labelledby="city-establishments-heading"
        >
          <h2 id="city-establishments-heading">{cityEconomyCopy.establishments}</h2>
          <section className="city-establishment-group">
            <h3>{railCopy.connections}</h3>
            {data.connections?.length ? (
              <ul className="city-detail-cards">
                {data.connections.map(({ id, name, kind }) => (
                  <li key={id}>
                    <Link to={`/cities/${encodeURIComponent(id)}`}>{name}</Link>
                    <span>{railCopy.services[kind]}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>{railCopy.noConnections}</p>
            )}
          </section>
          <section className="city-establishment-group">
            <h3>{copy.parks}</h3>
            {parks.length ? (
              <ul className="city-detail-cards city-park-list">
                {parks.map((park) => (
                  <li key={park.id}>
                    <strong>{park.name}</strong>
                    <span>{copy.parkCapacityDetail(park.capacity)}</span>
                    <span>{copy.parkTierDetail(copy.parkTiers[park.tier])}</span>
                    <span>
                      {copy.parkWallsDetail(
                        park.wallDistances.leftField,
                        park.wallDistances.centerField,
                        park.wallDistances.rightField,
                      )}
                    </span>
                    {park.quirks.length > 0 && (
                      <ul aria-label={copy.parkQuirks}>
                        {park.quirks.map(({ key }) => (
                          <li key={key}>{copy.parkQuirkNames[key]}</li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p>{copy.noParks}</p>
            )}
          </section>
          <section className="city-establishment-group">
            <h3>
              {cityEconomyCopy.title} <span className="city-count">({data.businessCount})</span>
            </h3>
            {data.businessCount > 0 ? (
              <>
                <CityBusinessList businesses={data.businesses} />
                <Link to={`/cities/${encodeURIComponent(city.id)}/economy`}>
                  {cityEconomyCopy.title}
                </Link>
              </>
            ) : (
              <p>{cityEconomyCopy.noBusinesses}</p>
            )}
          </section>
        </section>
        <section className="league-panel" aria-labelledby="city-events-heading">
          <h2 id="city-events-heading">{civicEconomyCopy.events}</h2>
          <CityEvents events={civicEconomy?.events ?? []} />
        </section>
        <CityCivicFigures
          figures={data.civicFigures ?? []}
          interests={interests}
          cityId={city.id}
        />
        <AccordionGroup>
          <AccordionSection title={`${copy.players} (${data.playerCount})`}>
            {players.length ? (
              <ul className="player-card-grid city-hometown-list">
                {players.map((player) => (
                  <li key={player.id}>
                    <PlayerCardLink player={player} />
                    <p className="city-player-affinity">
                      {copy.sceneMatch(Math.round(player.affinity.scene * 100))}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p>{copy.noPlayers}</p>
            )}
            <nav className="player-pagination" aria-label={copy.players}>
              {page > 1 && <Link to={`?page=${page - 1}`}>{copy.previous}</Link>}
              {data.hasNext && <Link to={`?page=${page + 1}`}>{copy.next}</Link>}
            </nav>
          </AccordionSection>
        </AccordionGroup>
      </div>
    </>
  );
}
