import { Link, useNavigate, useSearchParams } from 'react-router';
import { useEffect } from 'react';
import { leaguePath } from '#api/league-path';
import { LeagueSchedule } from '#components/league/league-schedule';
import { SeasonSelection } from '#components/league/season-selection';
import { ReadError } from '#components/league/read-error';
import { TabBlock } from '#components/tab-block';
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

export type ScheduleRoute = {
  kind: 'schedule';
  playoffs: boolean;
  page: string | null;
  slate: string | null;
  team: string | null;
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
      <header className="league-heading league-detail-heading">
        <h2>{copy.schedule}</h2>
        {selected && (
          <p>
            {selected.name} ·{' '}
            <Link to={leaguePath(leagueId, `/schedule?${allTeams}`)}>{copy.allTeams}</Link>
          </p>
        )}
      </header>
      {league.season.schedulePublished ? (
        <ScheduleTabs
          route={{ ...route, team: selected?.id ?? null }}
          mode={league.season.mode}
          switchingSeason={switchingSeason}
          playoffActive={league.season.phase === 'postseason'}
        />
      ) : (
        <p>{copy.schedulePending}</p>
      )}
    </>
  );
}

type ScheduleTab = ScheduleView | 'playoffs';

function ScheduleTabs({
  route,
  mode,
  playoffActive,
  switchingSeason,
}: {
  route: ScheduleRoute;
  mode: SchedulingMode;
  playoffActive: boolean;
  switchingSeason: boolean;
}) {
  const schedulePath = leaguePath(useLeagueId(), '/schedule');
  const { view, page, slate } = route;
  const navigate = useNavigate();
  const [currentQuery] = useSearchParams();
  const season = currentQuery.get('season');
  const current = season ? `${schedulePath}?season=${encodeURIComponent(season)}` : schedulePath;
  const { result, retry } = useLeagueSchedule(view, page, slate, route.team, !route.playoffs);
  const data = result.status === 'ready' ? result.value : null;
  const selected: ScheduleTab = route.playoffs ? 'playoffs' : slate && data ? data.view : view;
  const ready = Boolean(data);
  useEffect(() => {
    if (ready && window.location.hash && slate)
      document.getElementById(`slate-${Number(slate)}`)?.scrollIntoView();
  }, [ready, slate]);

  function select(next: ScheduleTab) {
    if (next === selected) return;
    const search = new URLSearchParams(next === 'playoffs' ? { panel: next } : { view: next });
    if (route.team) search.set('team', route.team);
    if (season) search.set('season', season);
    void navigate(`${schedulePath}?${search}`);
  }

  const content = switchingSeason ? (
    <p role="status">{copy.loadingSchedule}</p>
  ) : (
    <SchedulePanelData
      data={data}
      state={result.status}
      retry={retry}
      current={current}
      selected={selected}
      team={route.team}
      mode={mode}
    />
  );
  const tabs = scheduleViews.map((id) => ({
    id: id as ScheduleTab,
    label: copy.scheduleViews[id],
    content,
  }));
  return (
    <TabBlock
      label={copy.schedule}
      selected={selected}
      onSelect={select}
      controls={<SeasonSelection />}
      tabs={
        playoffActive || route.playoffs
          ? [
              ...tabs,
              { id: 'playoffs', label: playoffCopy.title, content: <LeaguePlayoffsContent /> },
            ]
          : tabs
      }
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
}: {
  data: Parameters<typeof LeagueSchedule>[0]['page'] | null;
  state: 'error' | 'ready' | 'loading';
  retry: () => void;
  current: string;
  selected: ScheduleTab;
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
    return <LeagueSchedule page={data} teamId={team ?? undefined} mode={mode} />;
  return <p role="status">{copy.loadingSchedule}</p>;
}
