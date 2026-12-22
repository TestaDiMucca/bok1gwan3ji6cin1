import { useManagementRead } from '#hooks/use-management';
import { ReadStatus } from '#components/management/forms';
import type { FinancialOutlook } from '#models/financial-outlook';
import { financialOutlookCopy as copy } from '#copy/en/front-office';

export function ClubFinancialOutlook({ teamId }: { teamId: string }) {
  const read = useManagementRead<FinancialOutlook>(
    `/api/manage/teams/${encodeURIComponent(teamId)}/financial-outlook`,
    true,
  );
  const format = (value: number | null) => (value == null ? '–' : value.toLocaleString());
  return (
    <section className="league-panel management-panel financial-outlook">
      <h2>{copy.title}</h2>
      {(!read.data || read.error) && <ReadStatus error={read.error} retry={read.refresh} />}
      {read.data && (
        <>
          <p>{copy.units}</p>
          <div className="table-scroll" role="region" aria-label={copy.title} tabIndex={0}>
            <table className="season-stats" aria-label={copy.title}>
              <thead>
                <tr>
                  {[
                    copy.ordinal,
                    copy.funding,
                    copy.source,
                    copy.active,
                    copy.released,
                    copy.reserved,
                    copy.available,
                  ].map((label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {read.data.rows.map((r) => (
                  <tr key={r.ordinal}>
                    <th scope="row">{r.ordinal}</th>
                    <td>{format(r.funding)}</td>
                    <td>
                      {r.source ? copy[r.source] : copy.missing}
                      {r.sourceOrdinal != null && r.source !== 'frozen' && ` · ${r.sourceOrdinal}`}
                    </td>
                    <td>{format(r.active)}</td>
                    <td>{format(r.released)}</td>
                    <td>{format(r.reserved)}</td>
                    <td>{format(r.available)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3>{copy.income}</h3>
          <div className="table-scroll" role="region" aria-label={copy.income} tabIndex={0}>
            <table className="season-stats" aria-label={copy.income}>
              <thead>
                <tr>
                  {[copy.ordinal, copy.tickets, copy.sponsorship].map((label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {read.data.income.map((r) => (
                  <tr key={r.ordinal}>
                    <th scope="row">{r.ordinal}</th>
                    <td>{format(r.ticketUnits)}</td>
                    <td>{format(r.sponsorship)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <nav className="financial-outlook-links">
            <a href="#club-budget">{copy.budget}</a>
            <a href="#contract-actions">{copy.contracts}</a>
          </nav>
        </>
      )}
    </section>
  );
}
