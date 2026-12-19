import { useRef, useState } from 'react';
import { EditorSection } from '#components/management/editors/editor-section';
import { FormPanel, ReadStatus, SaveStatus } from '#components/management/forms';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import { civicEconomyCopy as copy } from '#copy/en/civic-economy';
import type { CityEvent, CityEventManagement } from '#models/world/civic-economy';
import { AccordionGroup, AccordionSection } from '#components/ui/accordion';
import { Pagination } from '#components/ui/pagination';
import { paginationCopy } from '#copy/en/pagination';
import { CityEvents } from './city-events.tsx';

export function CityEventEditor({ cityId }: { cityId: string }) {
  const path = `/api/manage/world/cities/${encodeURIComponent(cityId)}/events`;
  const read = useManagementRead<CityEventManagement>(path, true);
  if (!read.data) return <ReadStatus error={read.error} retry={read.refresh} />;
  return (
    <>
      <EditorSection
        title={copy.events}
        action={copy.editEvents}
        summary={<CityEvents events={read.data.events} />}
      >
        <EventManagement path={path} refreshSummary={read.refresh} />
      </EditorSection>
      <AccordionGroup>
        <AccordionSection title={copy.receipts}>
          {read.data.receipts.length ? (
            <ul className="management-list">
              {read.data.receipts.map(({ teamId, club, units }) => (
                <li key={teamId}>
                  <strong>{club}</strong>
                  <span>
                    {units.toLocaleString('en')} {copy.fundingUnits}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p>{copy.noReceipts}</p>
          )}
        </AccordionSection>
      </AccordionGroup>
    </>
  );
}

function EventManagement({ path, refreshSummary }: { path: string; refreshSummary: () => void }) {
  const [page, setPage] = useState(1);
  const read = useManagementRead<CityEventManagement>(`${path}?page=${page}`, true);
  const form = useManagementWrite();
  const formRef = useRef<HTMLFormElement>(null);
  const data = read.data;
  async function submit(fields: FormData) {
    const result = await form.write(path, 'POST', {
      name: fields.get('name'),
      day: fields.get('day'),
    });
    if (result.ok) {
      formRef.current?.reset();
      setPage(1);
      read.refresh();
      refreshSummary();
    }
  }
  async function cancel(event: CityEvent) {
    if (form.pending || !window.confirm(copy.cancelEvent(event.name))) return;
    const result = await form.write(`${path}/${encodeURIComponent(event.id)}/cancel`, 'PUT', {});
    if (result.ok) {
      read.refresh();
      refreshSummary();
    }
  }
  return (
    <>
      {data && read.error && <ReadStatus error={read.error} retry={read.refresh} />}
      <FormPanel
        formRef={formRef}
        title={copy.addEvent}
        action={copy.addEvent}
        submit={(fields) => void submit(fields)}
        pending={form.pending}
        status={<SaveStatus {...form} />}
      >
        <label>
          {copy.eventName}
          <input name="name" required maxLength={120} />
        </label>
        <label>
          {copy.date}
          <input name="day" type="date" required />
        </label>
      </FormPanel>
      <section className="league-panel management-panel">
        <h2>{copy.events}</h2>
        {data ? (
          <CityEvents
            events={data.events}
            pending={form.pending || read.refreshing}
            cancel={(event) => void cancel(event)}
          />
        ) : (
          <ReadStatus error={read.error} retry={read.refresh} />
        )}
        {(page > 1 || read.refreshing || data?.hasNext) && (
          <Pagination
            label={copy.events}
            status={paginationCopy.page(page)}
            previous={page > 1 && !read.refreshing ? () => setPage(page - 1) : undefined}
            next={data?.hasNext && !read.refreshing ? () => setPage(page + 1) : undefined}
          />
        )}
      </section>
    </>
  );
}
