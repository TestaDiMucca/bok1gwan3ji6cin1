import { useManagementRead } from '#hooks/use-management';
import type { MarketReport } from '#models/offseason';
import { AccordionGroup, AccordionSection } from '#components/ui/accordion';
import { offseasonCopy as copy } from '#copy/en/offseason';
import { useEditorSession } from '#components/management/session';

export function MarketReports({ leagueId }: { leagueId: string }) {
  const { session } = useEditorSession();
  return session?.account.role === 'admin' ? <AdminReports leagueId={leagueId} /> : null;
}

function AdminReports({ leagueId }: { leagueId: string }) {
  const read = useManagementRead<MarketReport[]>(
    `/api/manage/leagues/${encodeURIComponent(leagueId)}/market-reports`,
  );
  return (
    <AccordionGroup>
      <AccordionSection title={copy.marketReports}>
        <button type="button" onClick={read.refresh} disabled={read.refreshing}>
          {copy.refreshReports}
        </button>
        {read.error && <p role="alert">{read.error}</p>}
        {read.data?.length === 0 && <p>{copy.noReports}</p>}
        {read.data?.map((report) => (
          <section key={report.seasonId}>
            <h3>{copy.reportSeason(report.season)}</h3>
            <dl className="management-list">
              {(
                [
                  [copy.generated, report.generated],
                  [copy.signings, report.signings],
                  [copy.renewals, report.renewals],
                  [copy.releases, report.releases],
                  [copy.retired, report.retired],
                  [copy.closures, report.closures],
                  [copy.farmCleanups, report.farmCleanups],
                ] as const
              ).map(([label, count]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{count}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </AccordionSection>
    </AccordionGroup>
  );
}
