import { useState } from 'react';
import { EditorSection } from '#components/management/editors/editor-section';
import { FormPanel, ReadStatus, SaveStatus } from '#components/management/forms';
import { SelectField } from '#components/ui/controls';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import type { ClubBudgetManagement } from '#models/offseason';
import { frontOfficeManagementCopy as copy } from '#copy/en/front-office';

export function ClubBudgetSection({
  teamId,
  onChanged,
}: {
  teamId: string;
  onChanged?: () => void;
}) {
  const path = `/api/manage/teams/${encodeURIComponent(teamId)}/budget`;
  const read = useManagementRead<ClubBudgetManagement>(path);
  const data = read.data;
  return (
    <EditorSection
      title={copy.budgetTitle}
      disabled={!data || read.refreshing || Boolean(read.error)}
      summary={
        data && (
          <dl>
            <div>
              <dt>{copy.annualBudget}</dt>
              <dd>{data.annualBudget}</dd>
            </div>
            <div>
              <dt>{copy.fundingMode}</dt>
              <dd>{data.fundingMode === 'manual' ? copy.manualFunding : copy.automaticFunding}</dd>
            </div>
            <div>
              <dt>{copy.committedSalary}</dt>
              <dd>{data.committedSalary}</dd>
            </div>
            <div>
              <dt>{copy.releasedGuarantees}</dt>
              <dd>{data.releasedGuarantees}</dd>
            </div>
            <div>
              <dt>{copy.reservedOffers}</dt>
              <dd>{data.reservedOffers}</dd>
            </div>
            <div>
              <dt>{copy.repairOverruns}</dt>
              <dd>{data.repairOverruns}</dd>
            </div>
            <div>
              <dt>{copy.seasonOrdinal}</dt>
              <dd>{data.seasonOrdinal}</dd>
            </div>
          </dl>
        )
      }
    >
      {data ? (
        <BudgetEditor
          key={data.revision}
          path={path}
          data={data}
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

function BudgetEditor({
  path,
  data,
  refresh,
}: {
  path: string;
  data: ClubBudgetManagement;
  refresh: () => void;
}) {
  const write = useManagementWrite();
  const [action, setAction] = useState<'manual' | 'automatic'>(data.fundingMode);
  async function save(form: FormData) {
    const annualBudget = Number(form.get('annualBudget'));
    const reason = String(form.get('reason') ?? '').trim();
    const result = await write.write(path, 'PUT', {
      action,
      annualBudget,
      reason,
      revision: data.revision,
      operationKey: crypto.randomUUID(),
    });
    if (result.ok) refresh();
  }
  return (
    <FormPanel
      submit={(form) => void save(form)}
      action={copy.updateBudget}
      pending={write.pending}
      status={<SaveStatus {...write} />}
    >
      <SelectField
        label={copy.budgetAction}
        value={action}
        onChange={(event) => setAction(event.target.value as 'manual' | 'automatic')}
      >
        <option value="manual">{copy.manualFunding}</option>
        <option value="automatic">{copy.automaticFunding}</option>
      </SelectField>
      {action === 'manual' && (
        <label className="form-field">
          <span>{copy.annualBudget}</span>
          <input
            name="annualBudget"
            type="number"
            min="1"
            step="1"
            required
            defaultValue={data.annualBudget}
          />
        </label>
      )}
      <label className="form-field">
        <span>{copy.reason}</span>
        <textarea name="reason" minLength={5} maxLength={500} required />
      </label>
    </FormPanel>
  );
}
