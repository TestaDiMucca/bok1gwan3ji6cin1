import { useCallback } from 'react';
import { Link, useParams } from 'react-router';
import { worldFetch } from '#api/world-scope';
import { PageLayout } from '#components/layout/page';
import { Breadcrumb } from '#components/navigation/breadcrumb';
import { LoadingStatus } from '#components/ui/loading-status';
import { ReadError } from '#components/league/read-error';
import { usePollingRead } from '#hooks/use-polling-read';
import { CityStreet } from '#components/cities/city-street';
import { CityBusinessList } from '#components/cities/city-business-list';
import { useCityLighting } from '#components/cities/city-lighting';
import { cityEconomyCopy as copy } from '#copy/en/city-economy';
import type { CityEconomy } from '#models/city-economy';
import { cityCopy } from '#copy/en/cities';
import '#styles/cities.css';

export function CityEconomyPage() {
  const { id = '' } = useParams();
  const read = useCallback(
    async (signal: AbortSignal): Promise<CityEconomy | null> => {
      const response = await worldFetch('/api/cities/' + encodeURIComponent(id) + '/economy', {
        signal,
      });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(copy.title);
      return response.json();
    },
    [id],
  );
  const { result, retry } = usePollingRead(read, 30000, true);
  return (
    <PageLayout className="league-page">
      {result.status === 'loading' && <LoadingStatus>{copy.title}</LoadingStatus>}
      {result.status === 'error' && <ReadError message={copy.title} retry={retry} />}
      {result.status === 'ready' &&
        (result.value ? <EconomyContent data={result.value} /> : <p>City not found</p>)}
    </PageLayout>
  );
}

function EconomyContent({ data }: { data: CityEconomy }) {
  const { lighting, control } = useCityLighting(data.timeZone);
  return (
    <>
      <Breadcrumb
        links={[
          { href: '/world', label: cityCopy.world },
          { href: '/cities/' + encodeURIComponent(data.city.id), label: data.city.name },
        ]}
        current={copy.title}
      />
      <h1>{copy.title}</h1>
      {control}
      {data.businesses.length ? (
        <>
          <CityStreet data={data} lighting={lighting} />
          <section className="league-panel">
            <h2>{copy.businesses}</h2>
            <CityBusinessList businesses={data.businesses} />
          </section>
        </>
      ) : (
        <p>
          {copy.noBusinesses}{' '}
          <Link to={'/cities/' + encodeURIComponent(data.city.id)}>{data.city.name}</Link>
        </p>
      )}
    </>
  );
}
