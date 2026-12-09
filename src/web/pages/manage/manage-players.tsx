import { EditorSection } from '#components/management/editors/editor-section';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';
import { useFormChanges } from '#hooks/use-form-changes';
import { PlayerCreationFields } from '#components/management/player/player-core-fields';
import { Form, Link, useSearchParams } from 'react-router';
import { useState } from 'react';
import { MultiSelectDropdown } from '#components/ui/menu-controls';
import { PlayerStatSummary } from '#components/management/player/player-stat-summary';
import { FormPanel, ManagementPage, ReadStatus, SaveStatus } from '#components/management/forms';
import { managementCopy as copy } from '#copy/en/management';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import type { PlayerSeasonStats } from '#models/league/league-stats';
import {
  bulkPlayerDraftLimit,
  directoryPositions,
  type ManagedPlayer,
  type PlayerDirectoryEntry,
} from '#models/management';

const path = '/api/manage/players';

export function ManagePlayersPage() {
  const [query] = useSearchParams();
  const [created, setCreated] = useState<ManagedPlayer>();
  const read = useManagementRead<{
    entries: (PlayerDirectoryEntry & { stats?: PlayerSeasonStats })[];
    hasNext: boolean;
  }>(`${path}?${query}`);
  const search = query.get('search') ?? '';
  const page = Math.max(1, Number(query.get('page')) || 1);
  const positions = query.getAll('position');
  const unsigned = query.get('unsigned') === '1';
  function link(number: number) {
    const next = new URLSearchParams(query);
    next.set('page', String(number));
    return `?${next}`;
  }
  return (
    <ManagementPage title={copy.players}>
      <BulkDraftLaunch
        onCreated={(player) => {
          setCreated(player);
          read.refresh();
        }}
      />
      <section className="league-panel management-panel">
        <h2>{copy.playerDirectory}</h2>
        <PlayerDirectoryFilters
          key={JSON.stringify([search, positions])}
          search={search}
          positions={positions}
          unsigned={unsigned}
        />
        {!read.data ? (
          <ReadStatus error={read.error} retry={read.refresh} />
        ) : (
          <>
            <ul className="management-list">
              {read.data.entries.map(({ id, name, position, club, retired, stats }) => (
                <li key={id}>
                  <Link
                    to={club ? `/manage/teams/${club.id}/players/${id}` : `/manage/players/${id}`}
                  >
                    {name}
                  </Link>
                  <span className="management-subtext">
                    {position} · {club?.name ?? copy.unsigned}
                    {retired ? ` · ${copy.retired}` : ''}
                  </span>
                  {stats && (
                    <PlayerStatSummary
                      role={stats.pitching ? 'pitcher' : 'batter'}
                      season={stats}
                    />
                  )}
                </li>
              ))}
            </ul>
            {read.data.entries.length === 0 && (
              <p className="management-subtext">{copy.noPlayers}</p>
            )}
            <nav className="player-pagination" aria-label={copy.playerPagination}>
              {page > 1 && (
                <Link rel="prev" to={link(page - 1)}>
                  {copy.previous}
                </Link>
              )}
              {read.data.hasNext && (
                <Link rel="next" to={link(page + 1)}>
                  {copy.next}
                </Link>
              )}
            </nav>
          </>
        )}
      </section>
      {created && (
        <p role="status">
          <Link to={`/manage/players/${created.id}`}>{String(created.profile.name)}</Link> ·{' '}
          {copy.unsigned}
        </p>
      )}
      <BackfillPanel />
    </ManagementPage>
  );
}

function PlayerDirectoryFilters({
  search,
  positions,
  unsigned,
}: {
  search: string;
  positions: string[];
  unsigned: boolean;
}) {
  const [selected, select] = useState(positions);
  return (
    <Form method="get" className="management-filter management-fields">
      {unsigned && <input type="hidden" name="unsigned" value="1" />}
      <label>
        {copy.searchPlayers}
        <input name="search" defaultValue={search} maxLength={120} />
      </label>
      <MultiSelectDropdown
        label={copy.filterPositions}
        summary={selected.length ? copy.positionsSelected(selected.length) : copy.allPositions}
        name="position"
        options={directoryPositions}
        selected={selected}
        change={select}
      />
      <button type="submit">{copy.applyFilters}</button>
      {unsigned && <Link to="/manage/players">{copy.allDirectoryPlayers}</Link>}
    </Form>
  );
}

function BulkDraftLaunch({ onCreated }: { onCreated: (player: ManagedPlayer) => void }) {
  return (
    <section className="league-panel management-panel">
      <h2>{copy.draftPlayers}</h2>
      <Form
        method="get"
        action="/manage/players/bulk"
        className="management-filter management-fields"
      >
        <label>
          {copy.playerDraftCount}
          <input
            type="number"
            name="count"
            min="1"
            max={bulkPlayerDraftLimit}
            defaultValue="10"
            required
          />
        </label>
        <button type="submit">{copy.reviewPlayerBatch}</button>
        <EditorSection inline title={copy.draftPlayer} action={copy.draftSinglePlayer}>
          <DraftPlayerForm onCreated={onCreated} />
        </EditorSection>
      </Form>
    </section>
  );
}

export function DraftPlayerForm({ onCreated }: { onCreated: (player: ManagedPlayer) => void }) {
  const changes = useFormChanges();
  const form = useManagementWrite();
  const editor = useEditorNavigation();
  const [created, setCreated] = useState<ManagedPlayer>();
  async function draft(fields: FormData) {
    const result = await form.write<ManagedPlayer>(path, 'POST', Object.fromEntries(fields));
    if (result.ok) {
      changes.mark('draft', false);
      setCreated(result.result);
      onCreated(result.result);
      editor?.saved();
    }
  }
  return (
    <>
      <FormPanel
        key={created?.id}
        title={copy.draftPlayer}
        note={copy.draftHint}
        action={copy.draftPlayer}
        change={() => changes.mark('draft', true)}
        pending={form.pending}
        status={<SaveStatus {...form} />}
        submit={(fields) => void draft(fields)}
      >
        <PlayerCreationFields />
      </FormPanel>
      {created && (
        <p role="status">
          <Link to={`/manage/players/${created.id}`}>{String(created.profile.name)}</Link> ·{' '}
          {copy.unsigned}
        </p>
      )}
    </>
  );
}

function BackfillPanel() {
  const form = useManagementWrite();
  const [updated, setUpdated] = useState<number>();
  async function fill() {
    if (!window.confirm(copy.backfillConfirm)) return;
    setUpdated(undefined);
    const result = await form.write<{ updated: number }>(`${path}/defaults`, 'POST', {});
    if (result.ok) setUpdated(result.result.updated);
  }
  return (
    <section className="league-panel management-panel">
      <h2>{copy.backfill}</h2>
      <p className="management-subtext">{copy.backfillHelp}</p>
      <button type="button" disabled={form.pending} onClick={() => void fill()}>
        {copy.backfill}
      </button>
      <SaveStatus pending={form.pending} error={form.error} />
      {updated !== undefined && <p role="status">{copy.backfilled(updated)}</p>}
    </section>
  );
}
