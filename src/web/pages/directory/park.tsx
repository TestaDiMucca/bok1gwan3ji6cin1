import { ParkFactorTrend } from '#components/statistics/park-factor-trend';
import { useCallback } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { SelectField } from '#components/ui/controls';
import type { ParkProfile } from '#models/park-factors';
import { worldFetch } from '#api/world-scope';
import { PageLayout } from '#components/layout/page';
import { Breadcrumb } from '#components/navigation/breadcrumb';
import { LoadingStatus } from '#components/ui/loading-status';
import { ReadError } from '#components/league/read-error';
import { usePollingRead } from '#hooks/use-polling-read';
import { ParkDiagram } from '#components/cities/parks/diagram';
import { ParkClubList } from '#components/cities/parks/clubs';
import { parkCopy as copy } from '#copy/en/parks';
import { cityCopy } from '#copy/en/cities';
import type { ParkDetail } from '#models/park-detail';
import '#styles/parks.css';

export function ParkPage() {
  const { id = '' } = useParams();
  const read = useCallback(
    async (signal: AbortSignal): Promise<ParkDetail | null> => {
      const response = await worldFetch('/api/parks/' + encodeURIComponent(id), { signal });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(copy.title);
      return response.json();
    },
    [id],
  );
  const { result, retry } = usePollingRead(read, 30000, true);
  return (
    <PageLayout className="league-page park-page">
      {result.status === 'loading' && <LoadingStatus>{copy.title}</LoadingStatus>}
      {result.status === 'error' && <ReadError message={copy.title} retry={retry} />}
      {result.status === 'ready' &&
        (result.value ? <ParkContent detail={result.value} /> : <p>{copy.missing}</p>)}
    </PageLayout>
  );
}

function ParkContent({ detail }: { detail: ParkDetail }) {
  const { park, city, teams, attendance } = detail;
  return (
    <>
      <Breadcrumb
        links={[
          { href: '/world', label: cityCopy.world },
          { href: '/cities/' + encodeURIComponent(city.id), label: city.name },
        ]}
        current={park.name}
      />
      <h1>{park.name}</h1>
      <section className="league-panel park-overview">
        <h2>{copy.identity}</h2>
        <div className="park-overview-content">
          <dl className="park-facts">
            <div>
              <dt>{cityCopy.parkCapacity}</dt>
              <dd>{park.capacity.toLocaleString()}</dd>
            </div>
            <div>
              <dt>{copy.family}</dt>
              <dd>{park.layout ? copy.families[park.layout.family] : '—'}</dd>
            </div>
            <div>
              <dt>{copy.surface}</dt>
              <dd>{park.surface ? copy.surfaces[park.surface.type] : '—'}</dd>
            </div>
            <div>
              <dt>{copy.condition}</dt>
              <dd>{park.surface?.condition ?? '—'}</dd>
            </div>
            {park.layout && (
              <div>
                <dt>{copy.foul}</dt>
                <dd>
                  {copy.left} {park.layout.foul.left} ft · {copy.right} {park.layout.foul.right} ft
                  · {copy.backstop} {park.layout.foul.backstop} ft
                </dd>
              </div>
            )}
          </dl>
          <ParkDiagram park={park} />
        </div>
      </section>
      <ParkFactors profiles={detail.factors ?? []} history={detail.factorHistory ?? []} />
      <section className="league-panel">
        <h2>{copy.clubs}</h2>
        {teams.length ? <ParkClubList clubs={teams} /> : <p>{copy.noClubs}</p>}
      </section>
      <section className="league-panel">
        <h2>{copy.attendance}</h2>
        <dl className="park-facts">
          <div>
            <dt>{copy.games}</dt>
            <dd>{attendance.games}</dd>
          </div>
          <div>
            <dt>{copy.admissions}</dt>
            <dd>{attendance.admissions.toLocaleString()}</dd>
          </div>
          <div>
            <dt>{copy.receipts}</dt>
            <dd>{attendance.ticketUnits.toLocaleString()}</dd>
          </div>
        </dl>
      </section>
    </>
  );
}

function ParkFactors({
  profiles,
  history,
}: {
  profiles: readonly ParkProfile[];
  history: readonly import('#models/park-factors').ParkFactor[];
}) {
  const [params, setParams] = useSearchParams();
  const id = (p: ParkProfile) => JSON.stringify([p.seasonId, p.revision]);
  const selected = profiles.find((p) => id(p) === params.get('factorScope')) ?? profiles[0];
  return (
    <section className="league-panel park-factors-panel">
      <h2>{copy.factors}</h2>
      {!selected ? (
        <p>{copy.noFactors}</p>
      ) : (
        <>
          {profiles.length > 1 && (
            <SelectField
              label={copy.factorScope}
              value={id(selected)}
              onChange={(e) =>
                setParams((previous) => {
                  const next = new URLSearchParams(previous);
                  next.set('factorScope', e.target.value);
                  return next;
                })
              }
            >
              {profiles.map((p) => (
                <option key={id(p)} value={id(p)}>
                  {p.league} · {p.season} · {copy.revision(p.revision)}
                </option>
              ))}
            </SelectField>
          )}
          <p>
            {copy.neutral} · {selected.games} {copy.games.toLowerCase()}
          </p>
          {selected.incomplete && <p>{copy.incomplete}</p>}
          <ParkFactorTrend profiles={profiles} />
          <div className="table-scroll" tabIndex={0} role="region" aria-label={copy.factors}>
            <table className="season-stats" aria-label={copy.factors}>
              <thead>
                <tr>
                  <th scope="col">{copy.metric}</th>
                  <th scope="col">{copy.factor}</th>
                  <th scope="col">{copy.opportunities}</th>
                </tr>
              </thead>
              <tbody>
                {selected.factors
                  .filter((f) => f.metric !== 'obp' && f.metric !== 'slg')
                  .map((f) => (
                    <tr key={f.metric}>
                      <th scope="row">{copy.metrics[f.metric]}</th>
                      <td>
                        {f.factor == null ? '–' : Math.round(f.factor)}{' '}
                        {f.provisional && <small>{copy.provisional}</small>}
                      </td>
                      <td>{f.opportunities?.toLocaleString() ?? '–'}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <details>
            <summary>{copy.method}</summary>
            <p>{copy.methodText}</p>
            <h3>{copy.history}</h3>
            <div className="table-scroll">
              <table className="season-stats" aria-label={copy.history}>
                <thead>
                  <tr>
                    <th scope="col">{copy.metric}</th>
                    <th scope="col">{copy.factor}</th>
                    <th scope="col">{copy.opportunities}</th>
                  </tr>
                </thead>
                <tbody>
                  {history
                    .filter((f) => f.metric !== 'obp' && f.metric !== 'slg')
                    .map((f) => (
                      <tr key={f.metric}>
                        <th scope="row">{copy.metrics[f.metric]}</th>
                        <td>{f.factor == null ? '–' : Math.round(f.factor)}</td>
                        <td>{f.opportunities?.toLocaleString() ?? '–'}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            <ul>
              {profiles.map((p) => (
                <li key={id(p)}>
                  {p.league} · {p.season} · {copy.revision(p.revision)} · {p.games}{' '}
                  {copy.games.toLowerCase()}
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </section>
  );
}
