import { Link } from 'react-router';
import { type ReactNode, useCallback, useState } from 'react';
import { worldFetch } from '#api/world-scope';
import { usePollingRead } from '#hooks/use-polling-read';
import { headlinePageSize, type Headline, type HeadlineScope } from '#models/headline';
import { SegmentedFilter } from '#components/ui/controls';
import { Pagination } from '#components/ui/pagination';
import { paginationCopy } from '#copy/en/pagination';
import { headlinesCopy as copy } from '#copy/en/headlines';
import '#styles/controls/tab-block.css';
import '#styles/headlines.css';

const scopeLabels: Record<HeadlineScope, string> = {
  world: copy.world,
  league: copy.league,
  all: copy.all,
};

export function Headlines({
  leagueId,
  teamId,
  initialScope = 'league',
  scopeOptions,
}: {
  leagueId?: string;
  teamId?: string;
  initialScope?: HeadlineScope;
  scopeOptions?: readonly HeadlineScope[];
}) {
  const [selectedScope, setSelectedScope] = useState<HeadlineScope>(initialScope);
  const [page, setPage] = useState(0);
  const scope = scopeOptions ? selectedScope : initialScope;
  const read = useCallback(
    async (signal: AbortSignal): Promise<Headline[]> => {
      const query = new URLSearchParams();
      query.set('scope', scope);
      if (leagueId) query.set('league', leagueId);
      if (teamId) query.set('team', teamId);
      if (page > 0) query.set('page', String(page));
      const response = await worldFetch('/api/headlines' + (query.size ? '?' + query : ''), {
        signal,
      });
      if (!response.ok) throw new Error('Could not load headlines.');
      return response.json() as Promise<Headline[]>;
    },
    [leagueId, page, scope, teamId],
  );
  const { result } = usePollingRead(read, 30000, true);
  const headlines = result.status === 'ready' ? (result.value ?? []) : [];
  if (hideEmptyPanel(result.status, headlines, Boolean(scopeOptions), teamId)) return null;
  const hasNextPage = headlines.length > headlinePageSize;
  const visibleHeadlines = headlines.slice(0, headlinePageSize);
  return (
    <section className="league-panel headline-panel" aria-label="Headlines">
      <div className="league-panel-heading headline-panel-heading">
        <h2>{copy.title}</h2>
        {scopeOptions && (
          <SegmentedFilter
            label={copy.scope}
            options={scopeOptions.map((value) => ({ value, label: scopeLabels[value] }))}
            value={selectedScope}
            change={(value) => {
              setSelectedScope(value);
              setPage(0);
            }}
          />
        )}
      </div>
      {result.status !== 'ready' ? (
        <p className="headline-empty">{result.status === 'error' ? copy.error : copy.loading}</p>
      ) : visibleHeadlines.length > 0 ? (
        <ul className="headline-list">
          {visibleHeadlines.map((item) => (
            <li key={item.id}>
              <div className="headline-content">
                <div className="headline-title">{emphasizeLinkedNames(item.title, item.links)}</div>
                {item.links.length > 0 && (
                  <div className="headline-links">
                    {item.links.map((link, index) => (
                      <span key={link.path}>
                        {index > 0 && <span aria-hidden="true"> · </span>}
                        <Link to={link.path}>{link.label}</Link>
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <time dateTime={new Date(item.createdAt).toISOString()}>
                {new Date(item.createdAt).toLocaleString()}
              </time>
            </li>
          ))}
        </ul>
      ) : (
        <p className="headline-empty">{copy.empty}</p>
      )}
      {(page > 0 || hasNextPage) && (
        <Pagination
          label={copy.pages}
          status={paginationCopy.page(page + 1)}
          previous={page > 0 ? () => setPage((current) => current - 1) : undefined}
          next={hasNextPage ? () => setPage((current) => current + 1) : undefined}
        />
      )}
    </section>
  );
}

function emphasizeLinkedNames(title: string, links: Headline['links']) {
  const names = [
    ...new Set(
      links
        .filter(({ path }) => /^\/(?:teams|player|leagues)\//.test(path))
        .map(({ label }) => label.trim())
        .filter((label) => label.length > 1),
    ),
  ].sort((a, b) => b.length - a.length);
  if (!names.length) return title;

  const pattern = new RegExp(
    `(^|[^\\p{L}\\p{N}])(${names.map(escapeRegExp).join('|')})(?=$|[^\\p{L}\\p{N}])`,
    'giu',
  );
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const match of title.matchAll(pattern)) {
    const start = (match.index ?? cursor) + match[1].length;
    if (start > cursor) parts.push(title.slice(cursor, start));
    parts.push(<strong key={start}>{match[2]}</strong>);
    cursor = start + match[2].length;
  }
  if (!parts.length) return title;
  if (cursor < title.length) parts.push(title.slice(cursor));
  return parts;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hideEmptyPanel(
  status: string,
  headlines: readonly Headline[],
  hasScopeOptions: boolean,
  teamId?: string,
) {
  return !hasScopeOptions && !teamId && (status !== 'ready' || headlines.length === 0);
}
