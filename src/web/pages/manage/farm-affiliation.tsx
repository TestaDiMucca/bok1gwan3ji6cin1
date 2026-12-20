import { useState } from 'react';
import { FormPanel, SaveStatus, ReadStatus } from '#components/management/forms';
import { SelectField } from '#components/ui/controls';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import { farmCopy as copy } from '#copy/en/farms';

export interface FarmClubChoice {
  id: string;
  name: string;
  revision: number;
  classification: string;
}
export function FarmAffiliation({
  clubs,
  refresh,
  changed,
}: {
  clubs: FarmClubChoice[];
  refresh: () => void;
  changed: (dirty: boolean) => void;
}) {
  const [parent, setParent] = useState('');
  const [affiliate, setAffiliate] = useState('');
  const [preview, setPreview] = useState(false);
  const form = useManagementWrite();
  const selected = clubs.find(({ id }) => id === parent);
  const detail = useManagementRead<{
    revision: number;
    links: { kind: string; farmRoster: { id: string; name: string; publicKnown: boolean }[] }[];
  }>(`/api/manage/teams/${encodeURIComponent(parent || '__none__')}/farms`);
  async function submit() {
    if (!preview) {
      setPreview(true);
      return;
    }
    const result = await form.write('/api/manage/farms/affiliation', 'POST', {
      parentId: parent,
      affiliateId: affiliate || null,
      revision: detail.data?.revision,
    });
    if (result.ok) {
      changed(false);
      setPreview(false);
      refresh();
      detail.refresh();
    }
  }
  return (
    <FormPanel
      title={copy.affiliation}
      action={preview ? copy.confirmAffiliation : copy.previewAffiliation}
      submit={() => void submit()}
      pending={form.pending}
      submitDisabled={!selected || !detail.data}
      status={<SaveStatus {...form} />}
    >
      <SelectField
        label={copy.parent}
        value={parent}
        onChange={(e) => {
          changed(Boolean(e.target.value));
          setParent(e.target.value);
          setAffiliate('');
          setPreview(false);
        }}
      >
        <option value="">{copy.chooseClub}</option>
        {clubs
          .filter((c) => c.classification !== 'moon')
          .map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
      </SelectField>
      <SelectField
        label={copy.farm}
        value={affiliate}
        onChange={(e) => {
          changed(true);
          setAffiliate(e.target.value);
          setPreview(false);
        }}
      >
        <option value="">{copy.restoreAutomatic}</option>
        {clubs
          .filter(
            (c) => c.classification === (selected?.classification === 'sun' ? 'earth' : 'moon'),
          )
          .map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
      </SelectField>
      {parent && detail.error && <ReadStatus error={detail.error} retry={detail.refresh} />}
      {preview && (
        <section>
          <h3>{copy.retainedReserves}</h3>
          <ul>
            {detail.data?.links
              .filter((l) => l.kind === 'automatic')
              .flatMap((l) => l.farmRoster)
              .map((p) => (
                <li key={p.id}>
                  {p.name}
                  {p.publicKnown ? ` · ${copy.knownPlayer}` : ''}
                </li>
              ))}
          </ul>
          <button type="button" onClick={() => setPreview(false)}>
            {copy.cancelAffiliation}
          </button>
        </section>
      )}
    </FormPanel>
  );
}
