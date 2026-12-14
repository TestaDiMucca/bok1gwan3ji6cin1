import { Link, useNavigate, useSearchParams } from 'react-router';
import { useCallback, useEffect } from 'react';
import { leaguePath } from '#api/league-path';
import { readPublicOffseason } from '#api/league';
import { OffseasonActivity } from '#components/league/offseason-activity';
import { LeagueSchedule } from '#components/league/league-schedule';
import { SeasonSelection } from '#components/league/season-selection';
import { ReadError } from '#components/league/read-error';
import { useLeagueScheduleCalendar, useLeagueScheduleList } from '#hooks/use-league';
import { ScheduleCalendar } from '#components/league/schedule/schedule-calendar';
import { ScheduleList } from '#components/league/schedule/schedule-list';
import { TabBlock } from '#components/layout/tab-block';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeagueSchedule } from '#hooks/use-league';
import { useLeagueId } from '#hooks/use-league-scope';
import {
  scheduleViews,
  type LeagueOverview,
  type SchedulingMode,
  type ScheduleView,
} from '#models/league/league';

import { playoffCopy } from '#copy/en/playoffs';
import { LeaguePlayoffsContent } from '#pages/playoffs';
import { LoadingStatus } from '#components/ui/loading-status';
import { usePollingRead } from '#hooks/use-polling-read';

export type ScheduleRoute = {
  kind: 'schedule';
  playoffs: boolean;
  hotStove: boolean;
  explicitView: boolean;
  page: string | null;
  slate: string | null;
  team: string | null;
  layout: 'gameday' | 'calendar' | 'list';
  view: ScheduleView;
};

export function LeagueScheduleView({
  route,
  league,
  switchingSeason,
}: {
  route: ScheduleRoute;
  league: LeagueOverview;
  switchingSeason: boolean;
}) {
  const leagueId = useLeagueId();
  const [query] = useSearchParams();
  const allTeams = new URLSearchParams(query);
  allTeams.delete('team');
  const selected = league.divisions
    .flatMap(({ teams }) => teams)
    .find(({ id }) => id === route.team);
  return (
    <>
      {selected && (
        <p className="league-schedule-team-filter">
          {selected.name} ·{' '}
          <Link to={leaguePath(leagueId, `/schedule?${allTeams}`)}>{copy.allTeams}</Link>
        </p>
      )}
      {league.season.schedulePublished ? (
        <ScheduleTabs
          route={{ ...route, team: selected?.id ?? null }}
          mode={league.season.mode}
          timeZone={league.season.calendarTimeZone ?? 'UTC'}
          switchingSeason={switchingSeason}
          playoffActive={league.season.phase === 'postseason'}
          offseason={Boolean(league.season.offseason)}
          paused={league.season.progress?.state === 'paused'}
        />
      ) : (
        <p>{copy.schedulePending}</p>
      )}
    </>
  );
}

type ScheduleTab = ScheduleView | 'playoffs' | 'hot-stove';

function ScheduleTabs({
  route,
  mode,
  timeZone,
  playoffActive,
  switchingSeason,
  offseason,
  paused,
}: {
  route: ScheduleRoute;
  mode: SchedulingMode;
  timeZone: string;
  playoffActive: boolean;
  switchingSeason: boolean;
  offseason: boolean;
  paused: boolean;
}) {
  const schedulePath = leaguePath(useLeagueId(), '/schedule');
  const { view, page, slate } = route;
  const navigate = useNavigate();
  const [currentQuery] = useSearchParams();
  const season = currentQuery.get('season');
  const current = withSeason(schedulePath, season);
  const hotStove = offseason && (route.hotStove || (!route.explicitView && !route.playoffs));
  const alternativeLayout = mode === 'constant' ? 'list' : 'calendar';
  const alternative = route.layout === alternativeLayout && !route.playoffs && !hotStove;
  const calendar = alternative && alternativeLayout === 'calendar';
  const list = alternative && alternativeLayout === 'list';
  const { result, retry } = useLeagueSchedule(
    view,
    page,
    slate,
    route.team,
    !route.playoffs && !hotStove && !alternative,
  );
  const data = result.status === 'ready' ? result.value : null;
  const calendarRead = useLeagueScheduleCalendar(route.team, calendar);
  const listRead = useLeagueScheduleList(route.team, list);
  const selected = selectedTab({ alternative, hotStove, route, slate, view, data });
  const ready = Boolean(data);
  useEffect(() => {
    if (ready && window.location.hash && slate)
      document.getElementById(`slate-${Number(slate)}`)?.scrollIntoView();
  }, [ready, slate]);

  function selectLayout(next: 'gameday' | 'calendar' | 'list') {
    const search = layoutSearch(next, route.team, season, hotStove || route.playoffs);
    void navigate(`${schedulePath}?${search}`);
  }

  function select(next: ScheduleTab) {
    if (next === selected) return;
    const search = new URLSearchParams(
      next === 'playoffs' || next === 'hot-stove' ? { panel: next } : { view: next },
    );
    if (route.team) search.set('team', route.team);
    if (season) search.set('season', season);
    void navigate(`${schedulePath}?${search}`);
  }

  const content = switchingSeason ? (
    <LoadingStatus>{copy.loadingSchedule}</LoadingStatus>
  ) : (
    <SchedulePanelData
      data={data}
      state={result.status}
      retry={retry}
      current={current}
      selected={selected ?? view}
      team={route.team}
      mode={mode}
      paused={paused}
    />
  );
  const tabs = scheduleViews.map((id) => ({
    id: id as ScheduleTab,
    label: copy.scheduleViews[id],
    content,
    disabled: alternative,
  }));
  return (
    <TabBlock
      label={copy.schedule}
      selected={selected}
      onSelect={select}
      controls={<SeasonSelection />}
      trailingControls={
        <LayoutToggle alternative={alternative} layout={alternativeLayout} select={selectLayout} />
      }
      afterTabs={
        <AlternativePanel
          alternative={alternative}
          switchingSeason={switchingSeason}
          layout={alternativeLayout}
          calendarRead={calendarRead}
          listRead={listRead}
          timeZone={timeZone}
          paused={paused}
        />
      }
      tabs={[
        ...hotStoveTab(offseason),
        ...tabs,
        ...playoffTab(playoffActive || route.playoffs, paused),
      ]}
    />
  );
}

function layoutSearch(
  next: 'gameday' | 'calendar' | 'list',
  team: string | null,
  season: string | null,
  resetView: boolean,
) {
  const search = new URLSearchParams();
  if (next !== 'gameday') search.set('layout', next);
  if (next !== 'gameday' || resetView) search.set('view', 'current');
  if (team) search.set('team', team);
  if (season) search.set('season', season);
  return search;
}

function AlternativePanel({
  alternative,
  switchingSeason,
  layout,
  calendarRead,
  listRead,
  timeZone,
  paused,
}: {
  alternative: boolean;
  switchingSeason: boolean;
  layout: 'calendar' | 'list';
  calendarRead: ReturnType<typeof useLeagueScheduleCalendar>;
  listRead: ReturnType<typeof useLeagueScheduleList>;
  timeZone: string;
  paused: boolean;
}) {
  if (!alternative) return null;
  if (switchingSeason) return <LoadingStatus>{copy.loadingSchedule}</LoadingStatus>;
  return layout === 'calendar' ? (
    <CalendarPanel read={calendarRead} timeZone={timeZone} />
  ) : (
    <ListPanel read={listRead} paused={paused} />
  );
}

function ListPanel({
  read,
  paused,
}: {
  read: ReturnType<typeof useLeagueScheduleList>;
  paused: boolean;
}) {
  const { result, retry } = read;
  if (result.status === 'error') return <ReadError message={copy.scheduleError} retry={retry} />;
  if (result.status === 'ready' && result.value)
    return <ScheduleList data={result.value} paused={paused} />;
  return <LoadingStatus>{copy.loadingSchedule}</LoadingStatus>;
}

function SchedulePanelData({
  data,
  state,
  retry,
  current,
  selected,
  team,
  mode,
  paused,
}: {
  data: Parameters<typeof LeagueSchedule>[0]['page'] | null;
  state: 'error' | 'ready' | 'loading';
  retry: () => void;
  current: string;
  selected: ScheduleTab;
  paused: boolean;
  team: string | null;
  mode: SchedulingMode;
}) {
  if (state === 'error') return <ReadError message={copy.scheduleError} retry={retry} />;
  if (state === 'ready' && !data)
    return (
      <p>
        {copy.slateUnavailable} <Link to={current}>{copy.currentSlate}</Link>
      </p>
    );
  if (data?.view === selected)
    return <LeagueSchedule page={data} teamId={team ?? undefined} mode={mode} paused={paused} />;
  return <LoadingStatus>{copy.loadingSchedule}</LoadingStatus>;
}

function CalendarPanel({
  read,
  timeZone,
}: {
  read: ReturnType<typeof useLeagueScheduleCalendar>;
  timeZone: string;
}) {
  const { result, retry } = read;
  if (result.status === 'error') return <ReadError message={copy.scheduleError} retry={retry} />;
  if (result.status === 'ready' && result.value)
    return <ScheduleCalendar data={result.value} timeZone={timeZone} />;
  return <LoadingStatus>{copy.loadingSchedule}</LoadingStatus>;
}

function selectedTab({
  alternative,
  hotStove,
  route,
  slate,
  view,
  data,
}: {
  alternative: boolean;
  hotStove: boolean;
  route: ScheduleRoute;
  slate: string | null;
  view: ScheduleView;
  data: { view: ScheduleView } | null;
}): ScheduleTab | undefined {
  if (alternative) return undefined;
  if (hotStove) return 'hot-stove';
  if (route.playoffs) return 'playoffs';
  return slate && data ? data.view : view;
}

function LayoutToggle({
  alternative,
  layout,
  select,
}: {
  alternative: boolean;
  layout: 'calendar' | 'list';
  select: (layout: 'gameday' | 'calendar' | 'list') => void;
}) {
  return (
    <TabBlock
      bare
      label={copy.scheduleLayout}
      selected={alternative ? layout : 'gameday'}
      onSelect={select}
      tabs={(['gameday', layout] as const).map((id) => ({
        id,
        label: copy.scheduleLayouts[id],
        content: null,
      }))}
    />
  );
}

function hotStoveTab(offseason: boolean) {
  return offseason
    ? [{ id: 'hot-stove' as const, label: copy.hotStove, content: <HotStoveContent /> }]
    : [];
}

function HotStoveContent() {
  const leagueId = useLeagueId();
  const [query] = useSearchParams();
  const season = query.get('season') ?? undefined;
  const read = useCallback(
    (signal: AbortSignal) => readPublicOffseason(leagueId, signal, season),
    [leagueId, season],
  );
  const { result, retry } = usePollingRead(read, 5000, true);
  if (result.status === 'loading') return <LoadingStatus>{copy.loadingSchedule}</LoadingStatus>;
  if (result.status === 'error')
    return <ReadError message={copy.transactionFailed} retry={retry} />;
  return (
    <div className="league-sections">
      {result.value && (
        <section className="league-panel" aria-labelledby="hot-stove-progress">
          <div className="league-panel-heading">
            <h2 id="hot-stove-progress">{copy.offseasonPhase[result.value.phase]}</h2>
            <span>{copy.offseasonRound(result.value.round, result.value.rounds)}</span>
            {result.value.blocked && (
              <span className="league-status" data-state="failed">
                {copy.offseasonBlocked}
              </span>
            )}
            {result.value.advancing && !result.value.paused && !result.value.blocked && (
              <span className="league-status">{copy.offseasonProcessing}</span>
            )}
            {result.value.nextDue !== null && (
              <time dateTime={new Date(result.value.nextDue).toISOString()}>
                {copy.offseasonNextRound(new Date(result.value.nextDue).toLocaleTimeString())}
              </time>
            )}
            {result.value.paused && (
              <span className="league-status" data-state="paused">
                {copy.offseasonPaused}
              </span>
            )}
          </div>
        </section>
      )}
      <OffseasonActivity />
    </div>
  );
}

function playoffTab(active: boolean, paused: boolean) {
  return active
    ? [
        {
          id: 'playoffs' as const,
          label: playoffCopy.title,
          content: <LeaguePlayoffsContent paused={paused} />,
        },
      ]
    : [];
}

function withSeason(path: string, season: string | null) {
  return season ? `${path}?season=${encodeURIComponent(season)}` : path;
}
