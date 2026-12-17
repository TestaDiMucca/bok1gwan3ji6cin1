import { useCallback, useRef, useState, type ReactElement, type ReactNode } from 'react';
import * as Tooltip from '@radix-ui/react-tooltip';
import { Link } from 'react-router';
import {
  Award,
  Crown,
  Gem,
  Medal,
  Shield,
  Sparkles,
  Star,
  Target,
  Trophy,
  TrendingUp,
  Users,
  Flag,
} from 'lucide-react';
import {
  awardNames,
  type AwardCategory,
  type AwardGroup,
  type AwardInstance,
} from '#models/awards';
import { awardCopy as copy } from '#copy/en/awards';
import { worldFetch } from '#api/world-scope';
import { usePollingRead } from '#hooks/use-polling-read';
import { usePlayerAwards } from '#hooks/use-award-groups';
import { useOverlayContainer } from '#components/ui/dialog';
import { Pagination } from '#components/ui/pagination';
import '#styles/awards.css';

const icons = {
  mvp: Crown,
  rookie: Sparkles,
  pearlPitch: Target,
  diamondBat: Gem,
  opalGlove: Shield,
  championshipMvp: Medal,
  mostImproved: TrendingUp,
  leagueTrophy: Trophy,
  divisionPennant: Flag,
  championshipRing: Award,
  allStar: Star,
} satisfies Record<AwardCategory, typeof Trophy>;

function AwardTooltip({ children, content }: { children: ReactElement; content: ReactNode }) {
  const container = useOverlayContainer();
  const focused = useRef(false);
  const [open, setOpen] = useState(false);
  return (
    <Tooltip.Provider delayDuration={450} skipDelayDuration={0}>
      <Tooltip.Root
        open={open}
        onOpenChange={(next) => {
          if (next || !focused.current) setOpen(next);
        }}
      >
        <Tooltip.Trigger
          asChild
          onFocus={() => {
            focused.current = true;
            setOpen(true);
          }}
          onBlur={() => {
            focused.current = false;
            setOpen(false);
          }}
          onClick={() => {
            focused.current = false;
            setOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              focused.current = false;
              setOpen(false);
            }
          }}
        >
          {children}
        </Tooltip.Trigger>
        <Tooltip.Portal container={container}>
          <Tooltip.Content
            className="ui-tooltip player-preview-tooltip"
            sideOffset={8}
            collisionPadding={12}
          >
            {content}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}

function AwardIcon({ category }: { category: AwardCategory }) {
  const Icon = icons[category] ?? Users;
  return <Icon aria-hidden="true" size={16} strokeWidth={1.8} />;
}

function InstanceLabel({ item }: { item: AwardInstance }) {
  const season = item.seasonNumber ? `?season=${item.seasonNumber}` : '';
  const teamQuery = item.seasonNumber
    ? `?season=${item.seasonNumber}&league=${encodeURIComponent(item.leagueId)}`
    : '';
  return (
    <span>
      {item.seasonName} ·{' '}
      <Link to={`/leagues/${encodeURIComponent(item.leagueId)}${season}`}>{item.leagueName}</Link>
      {item.teamId && item.teamName && (
        <>
          {' '}
          ·{' '}
          <Link to={`/teams/${encodeURIComponent(item.teamId)}${teamQuery}`}>{item.teamName}</Link>
        </>
      )}
    </span>
  );
}

function Preview({ groups }: { groups: AwardGroup[] }) {
  return (
    <div className="award-preview">
      <strong>{copy.preview}</strong>
      {groups.map((group) => (
        <div key={group.category}>
          <strong>{awardNames[group.category]}</strong>
          <ul>
            {group.recent.map((item) => (
              <li key={item.id}>
                {item.seasonName} · {item.leagueName}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function PlayerAwardBadge({ id }: { id: string }) {
  const groups = usePlayerAwards(id);
  if (!groups.length) return null;
  const count = groups.reduce((sum, g) => sum + g.count, 0);
  return (
    <AwardTooltip content={<Preview groups={groups} />}>
      <span
        className="award-inline"
        role="img"
        tabIndex={0}
        aria-label={`${copy.title} · ${copy.count(count)}`}
      >
        <Trophy aria-hidden="true" size={14} />
      </span>
    </AwardTooltip>
  );
}

async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await worldFetch(path, { signal });
  if (!response.ok) throw new Error(copy.failed);
  return response.json() as Promise<T>;
}

export function AwardHistory({ type, id }: { type: 'player' | 'team'; id: string }) {
  const path = `/api/awards/${type}/${encodeURIComponent(id)}`;
  const load = useCallback((signal: AbortSignal) => read<AwardGroup[]>(path, signal), [path]);
  const { result, retry } = usePollingRead(load, 30000, true);
  const [expanded, setExpanded] = useState<AwardCategory>();
  return (
    <section
      className={`league-panel award-history${type === 'team' ? ' team-award-history' : ''}`}
      aria-label={copy.title}
    >
      <h2>{copy.title}</h2>
      {result.status === 'loading' && <p role="status">…</p>}
      {result.status === 'error' && (
        <p role="alert">
          {copy.failed} <button onClick={retry}>{copy.retry}</button>
        </p>
      )}
      {result.status === 'ready' &&
        (result.value?.length ? (
          <div className="award-groups">
            {result.value.map((group) => (
              <div key={group.category}>
                <AwardTooltip content={<Preview groups={[group]} />}>
                  <button
                    type="button"
                    className="award-chip"
                    aria-expanded={expanded === group.category}
                    onClick={() =>
                      setExpanded(expanded === group.category ? undefined : group.category)
                    }
                  >
                    <AwardIcon category={group.category} /> {awardNames[group.category]}
                    {group.count > 1 && <span className="award-count">{group.count}</span>}
                  </button>
                </AwardTooltip>
                {expanded === group.category && <AwardList path={path} group={group} />}
              </div>
            ))}
          </div>
        ) : (
          <p>{copy.empty}</p>
        ))}
    </section>
  );
}

function AwardList({ path, group }: { path: string; group: AwardGroup }) {
  const [page, setPage] = useState(1);
  const load = useCallback(
    (signal: AbortSignal) =>
      read<{ instances: AwardInstance[]; total: number; pageSize: number }>(
        `${path}/history?category=${group.category}&page=${page}`,
        signal,
      ),
    [path, group.category, page],
  );
  const { result, retry } = usePollingRead(load, 30000, true);
  const pages =
    result.status === 'ready' && result.value
      ? Math.max(1, Math.ceil(result.value.total / result.value.pageSize))
      : 1;
  return (
    <div className="award-list" aria-label={copy.history}>
      {result.status === 'loading' && <p role="status">…</p>}
      {result.status === 'error' && (
        <p role="alert">
          {copy.failed} <button onClick={retry}>{copy.retry}</button>
        </p>
      )}
      {result.status === 'ready' && result.value && (
        <>
          <ul>
            {result.value.instances.map((item) => (
              <li key={item.id}>
                <InstanceLabel item={item} />
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <Pagination
              label={copy.history}
              status={copy.page(page, pages)}
              previous={page > 1 ? () => setPage(page - 1) : undefined}
              next={page < pages ? () => setPage(page + 1) : undefined}
            />
          )}
        </>
      )}
    </div>
  );
}
