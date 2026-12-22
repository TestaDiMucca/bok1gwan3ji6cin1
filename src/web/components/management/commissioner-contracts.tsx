import { useState } from 'react';
import { EditorSection } from '#components/management/editors/editor-section';
import { FormPanel, ReadStatus, SaveStatus } from '#components/management/forms';
import { SelectField } from '#components/ui/controls';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import type { CommissionerContractOptions, CommissionerContractPlayer } from '#models/offseason';
import { frontOfficeManagementCopy as copy } from '#copy/en/front-office';

export function CommissionerContractSection({
  teamId,
  onChanged,
}: {
  teamId: string;
  onChanged?: () => void;
}) {
  const path = `/api/manage/teams/${encodeURIComponent(teamId)}/contracts`;
  const read = useManagementRead<CommissionerContractOptions>(path);
  return (
    <EditorSection
      title={copy.contractActions}
      disabled={!read.data || read.refreshing || Boolean(read.error)}
      summary={null}
    >
      {read.data ? (
        <ContractEditor
          key={read.data.teamRevision}
          path={path}
          data={read.data}
          refresh={() => {
            read.refresh();
            onChanged?.();
          }}
        />
      ) : (
        <ReadStatus error={read.error} retry={read.refresh} />
      )}
    </EditorSection>
  );
}

function ContractEditor({
  path,
  data,
  refresh,
}: {
  path: string;
  data: CommissionerContractOptions;
  refresh: () => void;
}) {
  const unsigned = data.unsigned[0];
  const releasable = data.releasable[0];
  return (
    <div className="league-sections">
      {unsigned ? (
        <AssignForm
          key={`${unsigned.id}:${data.teamRevision}`}
          path={`${path}/assign`}
          data={data}
          selected={unsigned}
          refresh={refresh}
        />
      ) : (
        <p>{copy.noUnsignedPlayers}</p>
      )}
      {releasable ? (
        <ReleaseForm
          key={`${releasable.id}:${data.teamRevision}`}
          path={`${path}/release`}
          data={data}
          selected={releasable}
          refresh={refresh}
        />
      ) : (
        <p>{copy.noReleaseCandidates}</p>
      )}
    </div>
  );
}

function AssignForm({
  path,
  data,
  selected: initial,
  refresh,
}: {
  path: string;
  data: CommissionerContractOptions;
  selected: CommissionerContractPlayer;
  refresh: () => void;
}) {
  const write = useManagementWrite();
  const [playerId, setPlayerId] = useState(initial.id);
  const player = data.unsigned.find(({ id }) => id === playerId) ?? initial;
  const slots = data.availableSlots[player.role];
  async function submit(form: FormData) {
    const result = await write.write(path, 'POST', {
      playerId: player.id,
      playerRevision: player.playerRevision,
      teamRevision: data.teamRevision,
      slot: Number(form.get('slot')),
      salary: Number(form.get('salary')),
      seasons: Number(form.get('seasons')),
      reason: String(form.get('reason') ?? ''),
      operationKey: crypto.randomUUID(),
    });
    if (result.ok) refresh();
  }
  return (
    <FormPanel
      title={copy.assignPlayer}
      submit={(form) => void submit(form)}
      pending={write.pending}
      submitDisabled={!slots.length}
      status={<SaveStatus {...write} />}
    >
      <SelectField
        label={copy.unsignedPlayer}
        value={playerId}
        onChange={(event) => setPlayerId(event.target.value)}
      >
        {data.unsigned.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name} · {option.role}
          </option>
        ))}
      </SelectField>
      {slots.length ? (
        <SelectField key={player.role} label={copy.rosterSlot} name="slot" defaultValue={slots[0]}>
          {slots.map((slot) => (
            <option key={slot} value={slot}>
              {slot}
            </option>
          ))}
        </SelectField>
      ) : (
        <p>{copy.noRosterSlots}</p>
      )}
      <label className="form-field">
        <span>{copy.salary}</span>
        <input name="salary" type="number" min="5" step="1" defaultValue="5" required />
      </label>
      <SelectField label={copy.term} name="seasons" defaultValue="1">
        {[1, 2, 3, 4, 5].map((seasons) => (
          <option key={seasons} value={seasons}>
            {seasons}
          </option>
        ))}
      </SelectField>
      <ReasonField />
    </FormPanel>
  );
}

function ReleaseForm({
  path,
  data,
  selected: initial,
  refresh,
}: {
  path: string;
  data: CommissionerContractOptions;
  selected: CommissionerContractPlayer;
  refresh: () => void;
}) {
  const write = useManagementWrite();
  const [playerId, setPlayerId] = useState(initial.id);
  const player = data.releasable.find(({ id }) => id === playerId) ?? initial;
  async function submit(form: FormData) {
    const reason = String(form.get('reason') ?? '');
    const result = await write.write(path, 'POST', {
      playerId: player.id,
      playerRevision: player.playerRevision,
      teamRevision: data.teamRevision,
      reason,
      operationKey: crypto.randomUUID(),
    });
    if (result.ok) refresh();
  }
  return (
    <FormPanel
      title={copy.releasePlayer}
      submit={(form) => void submit(form)}
      pending={write.pending}
      status={<SaveStatus {...write} />}
    >
      <SelectField
        label={copy.releaseCandidate}
        value={playerId}
        onChange={(event) => setPlayerId(event.target.value)}
      >
        {data.releasable.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name} · {option.role}
          </option>
        ))}
      </SelectField>
      <label className="form-field" htmlFor="commissioner-release-reason">
        <span>{copy.reason}</span>
        <textarea
          id="commissioner-release-reason"
          name="reason"
          minLength={5}
          maxLength={500}
          required
        />
      </label>
    </FormPanel>
  );
}

function ReasonField() {
  return (
    <label className="form-field">
      <span>{copy.reason}</span>
      <textarea name="reason" minLength={5} maxLength={500} required />
    </label>
  );
}
