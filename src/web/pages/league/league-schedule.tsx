import { Link, useNavigate, useSearchParams } from 'react-router';
import { useEffect } from 'react';
import { leaguePath } from '#api/league-path';
import { LeagueSchedule } from '#components/league/league-schedule';
import { SeasonSelection } from '#components/league/season-selection';
import { ReadError } from '#components/league/read-error';
import { useLeagueScheduleCalendar } from '#hooks/use-league';
import { ScheduleCalendar } from '#components/league/schedule/schedule-calendar';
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

export type ScheduleRoute = {
  kind: 'schedule';
  playoffs: boolean;
  hotStove: boolean;
  explicitView: boolean;
  page: string | null;
  slate: string | null;
  team: string | null;
  layout: 'gameday' | 'calendar';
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
  const calendarCapable = mode !== 'constant';
  const calendar = calendarCapable && route.layout === 'calendar' && !route.playoffs && !hotStove;
  const { result, retry } = useLeagueSchedule(
    view,
    page,
    slate,
    route.team,
    !route.playoffs && !hotStove && !calendar,
  );
  const data = result.status === 'ready' ? result.value : null;
  const calendarRead = useLeagueScheduleCalendar(route.team, calendar);
  const selected = selectedTab({ calendar, hotStove, route, slate, view, data });
  const ready = Boolean(data);
  useEffect(() => {
    if (ready && window.location.hash && slate)
      document.getElementById(`slate-${Number(slate)}`)?.scrollIntoView();
  }, [ready, slate]);

  function selectLayout(next: 'gameday' | 'calendar') {
    const search = new URLSearchParams();
    if (next === 'calendar') search.set('layout', 'calendar');
    if (route.team) search.set('team', route.team);
    if (season) search.set('season', season);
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
    disabled: calendar,
  }));
  return (
    <TabBlock
      label={copy.schedule}
      selected={selected}
      onSelect={select}
      controls={<SeasonSelection />}
      trailingControls={
        calendarCapable && <LayoutToggle calendar={calendar} select={selectLayout} />
      }
      afterTabs={calendar ? <CalendarPanel read={calendarRead} timeZone={timeZone} /> : undefined}
      tabs={[
        ...hotStoveTab(offseason),
        ...tabs,
        ...playoffTab(playoffActive || route.playoffs, paused),
      ]}
    />
  );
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
  calendar,
  hotStove,
  route,
  slate,
  view,
  data,
}: {
  calendar: boolean;
  hotStove: boolean;
  route: ScheduleRoute;
  slate: string | null;
  view: ScheduleView;
  data: { view: ScheduleView } | null;
}): ScheduleTab | undefined {
  if (calendar) return undefined;
  if (hotStove) return 'hot-stove';
  if (route.playoffs) return 'playoffs';
  return slate && data ? data.view : view;
}

function LayoutToggle({
  calendar,
  select,
}: {
  calendar: boolean;
  select: (layout: 'gameday' | 'calendar') => void;
}) {
  return (
    <TabBlock
      bare
      label={copy.scheduleLayout}
      selected={calendar ? 'calendar' : 'gameday'}
      onSelect={select}
      tabs={(['gameday', 'calendar'] as const).map((id) => ({
        id,
        label: copy.scheduleLayouts[id],
        content: null,
      }))}
    />
  );
}

function hotStoveTab(offseason: boolean) {
  return offseason
    ? [{ id: 'hot-stove' as const, label: copy.hotStove, content: <p>{copy.hotStoveEmpty}</p> }]
    : [];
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
