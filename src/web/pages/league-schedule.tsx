import { useEffect, useState } from 'react';
import { leaguePath } from '#api/league-path';
import { LeagueSchedule } from '#components/league/league-schedule';
import { ReadError } from '#components/league/read-error';
import { TabBlock } from '#components/tab-block';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeagueSchedule } from '#hooks/use-league';
import { useLeagueId } from '#hooks/use-league-scope';
import { scheduleViews, type LeagueOverview, type ScheduleView } from '#models/league';

export type ScheduleRoute = { kind: 'schedule'; page: string | null; slate: string | null; team: string | null; view: ScheduleView };

export function LeagueScheduleView({ route, league }: { route: ScheduleRoute; league: LeagueOverview }) {
  const leagueId = useLeagueId();
  const selected = league.divisions.flatMap(({ teams }) => teams).find(({ id }) => id === route.team);
  return <>
    <header className="league-heading league-detail-heading">
      <h2>{copy.schedule}</h2>
      {selected && <p>{selected.name} · <a href={leaguePath(leagueId, `/schedule?view=${route.view}`)}>{copy.allTeams}</a></p>}
    </header>
    {league.season.schedulePublished ? <ScheduleTabs route={{ ...route, team: selected?.id ?? null }} /> : <p>{copy.schedulePending}</p>}
  </>;
}

function ScheduleTabs({ route }: { route: ScheduleRoute }) {
  const schedulePath = leaguePath(useLeagueId(), '/schedule');
  const [{ view, page, slate }, setSelection] = useState(route);
  const { result, retry } = useLeagueSchedule(view, page, slate, route.team);
  const data = result.status === 'ready' ? result.value : null;
  const selected = slate && data ? data.view : view;
  const ready = Boolean(data);
  useEffect(() => {
    if (ready && window.location.hash && slate) document.getElementById(`slate-${Number(slate)}`)?.scrollIntoView();
  }, [ready, slate]);

  function select(next: ScheduleView) {
    if (next === selected) return;
    const search = new URLSearchParams({ view: next });
    if (route.team) search.set('team', route.team);
    window.history.replaceState(null, '', `${schedulePath}?${search}`);
    setSelection({ ...route, view: next, page: null, slate: null });
  }

  let content;
  if (result.status === 'error') content = <ReadError message={copy.scheduleError} retry={retry} />;
  else if (result.status === 'ready' && !data) content = <p>{copy.slateUnavailable} <a href={schedulePath}>{copy.currentSlate}</a></p>;
  else if (data?.view === selected) content = <LeagueSchedule page={data} teamId={route.team ?? undefined} />;
  else content = <p role="status">{copy.loadingSchedule}</p>;

  return <TabBlock label={copy.schedule} selected={selected} onSelect={select}
    tabs={scheduleViews.map((id) => ({ id, label: copy.scheduleViews[id], content }))} />;
}
