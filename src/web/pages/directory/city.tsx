import { useCallback, useEffect } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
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
export function CityPage() {
  const { id = '' } = useParams();
  const [query] = useSearchParams();
  const page = Math.max(1, Number(query.get('page')) || 1);
  const read = useCallback((signal: AbortSignal) => readCity(id, page, signal), [id, page]);
  const { result, retry } = usePollingRead(read, 30000, true);
  const data = result.status === 'ready' ? result.value : null;
  useEffect(() => {
    if (data) document.title = data.city.name;
  }, [data]);
  return (
    <PageLayout className="league-page">
      {result.status === 'loading' && <LoadingStatus>{copy.loading}</LoadingStatus>}
      {result.status === 'error' && <ReadError message={copy.failed} retry={retry} />}
      {result.status === 'ready' &&
        (data ? <CityContent data={data} page={page} /> : <h1>{copy.missing}</h1>)}
    </PageLayout>
  );
}
function CityContent({ data, page }: { data: CityDetail; page: number }) {
  const { city, teams, parks, players, interests } = data;
  const names = new Map(interests.map(({ id, name }) => [id, name]));
  const locales = groupLocaleWeights(city.localeWeights.weights).filter(({ weight }) => weight > 0);
  const total = locales.reduce((sum, { weight }) => sum + weight, 0);
  return (
    <>
      <Breadcrumb links={[{ href: '/world', label: copy.world }]} current={city.name} />
      <header className="city-hero">
        <CitySkyline cityId={city.id} tier={city.tier} skyline={city.skyline} />
        <div className="city-title-card">
          <EntityAdminTitle
            editTo={`/manage/world/cities/${encodeURIComponent(city.id)}`}
            entity={city.name}
          >
            <h1>{city.name}</h1>
          </EntityAdminTitle>
          <p>
            {copy.classifications[city.tier]} · {city.regionName ?? copy.regions[city.region]}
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
              {teams.map((team) => (
                <li key={team.id}>
                  <Link to={`/teams/${encodeURIComponent(team.id)}`}>
                    <TeamIdentity team={team} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p>{copy.noTeams}</p>
          )}
        </section>
        <section className="league-panel" aria-labelledby="city-parks-heading">
          <h2 id="city-parks-heading">{copy.parks}</h2>
          {parks.length ? (
            <ul className="city-park-list">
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
        <section className="league-panel" aria-labelledby="city-players-heading">
          <h2 id="city-players-heading">
            {copy.players} <span className="city-count">{data.playerCount}</span>
          </h2>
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
        </section>
      </div>
    </>
  );
}
