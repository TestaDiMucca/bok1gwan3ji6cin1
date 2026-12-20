import { useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  EditPrompt,
  ManagementPage,
  ReadStatus,
  FormPanel,
  SaveStatus,
} from '#components/management/forms';
import { useManagementRead, useManagementWrite, useUnsavedEdits } from '#hooks/use-management';
import { useFormChanges } from '#hooks/use-form-changes';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';
import { EditorSection } from '#components/management/editors/editor-section';
import { LayerControls } from '#components/portraits/layer-controls';
import { DeferredPortrait as PlayerPortrait } from '#components/portraits/deferred-portrait';
import { MultiSelectDropdown } from '#components/ui/menu-controls';
import { TraitRatingFields } from '#components/management/trait-rating-fields';
import { coachRoles, type Coach, type CoachRole } from '#models/league/coach';
import { managerTraitKeys } from '#models/league/manager';
import { traitRating, traitScale } from '#helpers/trait-scale';
import { managerCopy } from '#copy/en/manager';
import { managementCopy } from '#copy/en/management';
import { coachCopy as copy } from '#copy/en/coaches';

interface Slot {
  seasonId: string;
  teamId: string;
  teamName: string;
  role: CoachRole;
  coachId: string | null;
}
interface Directory {
  coaches: Coach[];
  slots: Slot[];
}

export function ManageCoachesPage() {
  const read = useManagementRead<Directory>('/api/manage/coaches', true);
  const changes = useUnsavedEdits();
  const write = useManagementWrite();
  const [name, setName] = useState('');
  return (
    <ManagementPage title={copy.coaches}>
      <EditPrompt blocker={changes.blocker} />
      {read.data && read.error && <ReadStatus error={read.error} retry={read.refresh} />}
      <FormPanel
        action={copy.create}
        pending={write.pending}
        status={<SaveStatus error={write.error} />}
        submit={async () => {
          const r = await write.write('/api/manage/coaches', 'POST', { name });
          if (r.ok) {
            setName('');
            changes.mark('name', false);
            read.refresh();
          }
        }}
      >
        <label>
          {copy.name}
          <input
            required
            maxLength={120}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              changes.mark('name', Boolean(e.target.value));
            }}
          />
        </label>
      </FormPanel>
      {read.data ? (
        <>
          <section className="league-panel">
            <h2>{copy.coaches}</h2>
            <ul className="management-list">
              {read.data.coaches.map((c) => (
                <li key={c.id} className="management-entity-row">
                  <Link to={'/manage/coaches/' + encodeURIComponent(c.id)}>{c.name}</Link>
                  <span className="management-subtext">
                    {c.qualifications.map((r) => copy[r]).join(' · ')}
                    {c.retired && ' · ' + copy.retired}
                  </span>
                </li>
              ))}
            </ul>
          </section>
          <AssignmentForm
            data={read.data}
            refresh={read.refresh}
            changed={(dirty) => changes.mark('assignment', dirty)}
          />
        </>
      ) : (
        <ReadStatus error={read.error} retry={read.refresh} />
      )}
    </ManagementPage>
  );
}

function AssignmentForm({
  data,
  refresh,
  changed,
}: {
  data: Directory;
  refresh: () => void;
  changed: (dirty: boolean) => void;
}) {
  const write = useManagementWrite();
  const [index, setIndex] = useState(0);
  const [chosen, setChosen] = useState<{ id: string; expectedCoachId: string | null }>();
  const slot = data.slots[index];
  const occupied = new Set(data.slots.flatMap((s) => (s.coachId ? [s.coachId] : [])));
  const available = data.coaches.filter(
    (c) =>
      !c.retired &&
      c.qualifications.includes(slot?.role) &&
      (!occupied.has(c.id) || c.id === slot?.coachId),
  );
  if (!slot) return null;
  return (
    <section className="league-panel">
      <h2>{copy.assignments}</h2>
      <FormPanel
        pending={write.pending}
        status={<SaveStatus error={write.error} />}
        submit={async () => {
          const result = await write.write('/api/manage/coaches/assign', 'POST', {
            seasonId: slot.seasonId,
            teamId: slot.teamId,
            role: slot.role,
            expectedCoachId: chosen ? chosen.expectedCoachId : slot.coachId,
            coachId: chosen === undefined ? slot.coachId : chosen.id || null,
          });
          if (result.ok) {
            setChosen(undefined);
            changed(false);
            refresh();
          }
        }}
      >
        <label>
          {copy.assignment}
          <select
            value={index}
            onChange={(e) => {
              if (chosen !== undefined && !window.confirm(managementCopy.unsaved)) return;
              setIndex(Number(e.target.value));
              setChosen(undefined);
              changed(false);
            }}
          >
            {data.slots.map((s, i) => (
              <option key={s.seasonId + '/' + s.teamId + '/' + s.role} value={i}>
                {s.teamName} · {copy[s.role]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {copy.coach}
          <select
            value={chosen?.id ?? slot.coachId ?? ''}
            onChange={(e) => {
              setChosen({
                id: e.target.value,
                expectedCoachId: chosen ? chosen.expectedCoachId : slot.coachId,
              });
              changed(true);
            }}
          >
            <option value="">{copy.unassigned}</option>
            {available.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </FormPanel>
    </section>
  );
}

export function ManageCoachPage() {
  const { id = '' } = useParams();
  const path = '/api/manage/coaches/' + encodeURIComponent(id);
  const read = useManagementRead<Coach>(path);
  return (
    <ManagementPage
      title={read.data?.name ?? copy.coach}
      trail={[{ href: '/manage/coaches', label: copy.coaches }]}
    >
      {read.data ? (
        <EditorSection title={copy.coach} summary={<p>{read.data.name}</p>}>
          <CoachForm
            key={id + '/' + read.data.revision}
            coach={read.data}
            path={path}
            refresh={read.refresh}
          />
        </EditorSection>
      ) : (
        <ReadStatus error={read.error} retry={read.refresh} />
      )}
    </ManagementPage>
  );
}

function CoachForm({ coach, path, refresh }: { coach: Coach; path: string; refresh: () => void }) {
  const write = useManagementWrite();
  const changes = useFormChanges();
  const editor = useEditorNavigation();
  const [draft, setDraft] = useState(coach);
  const mark = () => changes.mark('coach', true);
  const update = (patch: Partial<Coach>) => {
    setDraft((c) => ({ ...c, ...patch }));
    mark();
  };
  return (
    <>
      <FormPanel
        pending={write.pending}
        status={<SaveStatus error={write.error} saved={write.saved} />}
        submit={async () => {
          const result = await write.write(path, 'PUT', draft);
          if (result.ok) {
            changes.mark('coach', false);
            refresh();
            editor?.saved();
          }
        }}
      >
        <label>
          {copy.name}
          <input required value={draft.name} onChange={(e) => update({ name: e.target.value })} />
        </label>
        <label>
          {copy.age}
          <input
            required
            type="number"
            min={18}
            max={120}
            value={draft.age}
            onChange={(e) => update({ age: e.target.valueAsNumber })}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={draft.retired}
            onChange={(e) => update({ retired: e.target.checked })}
          />
          {copy.retired}
        </label>
        <fieldset className="management-wide portrait-editor">
          <legend>{copy.portrait}</legend>
          <div className="portrait-stage">
            <PlayerPortrait recipe={draft.portrait} ageLines={draft.ageLines} />
          </div>
          <LayerControls
            managed
            recipe={draft.portrait}
            change={(portrait) => update({ portrait })}
            ageOverlay={{ value: draft.ageLines, change: (ageLines) => update({ ageLines }) }}
          />
        </fieldset>
        <fieldset className="management-fields">
          <legend>{copy.qualifications}</legend>
          <MultiSelectDropdown
            name="qualifications"
            label={copy.qualifications}
            summary={draft.qualifications.map((r) => copy[r]).join(', ') || copy.qualifications}
            options={coachRoles}
            selected={draft.qualifications}
            optionLabel={(r) => copy[r as CoachRole]}
            change={(qualifications) => update({ qualifications: qualifications as CoachRole[] })}
          />
        </fieldset>
        <fieldset className="management-fields">
          <legend>{copy.strengths}</legend>
          {coachRoles.map((role) => (
            <label key={role}>
              {copy[role]}
              <input
                type="number"
                required
                min={0}
                max={1}
                step="any"
                value={draft.strengths[role]}
                onChange={(e) =>
                  update({ strengths: { ...draft.strengths, [role]: e.target.valueAsNumber } })
                }
              />
            </label>
          ))}
        </fieldset>
        <TraitRatingFields
          legend={copy.traits}
          fields={managerTraitKeys.map((key) => ({ key, label: managerCopy.traitLabels[key] }))}
          values={draft.traits}
          change={(key, score) => {
            if (!Number.isFinite(score)) return;
            update({
              traits: {
                ...draft.traits,
                [key]:
                  traitRating(
                    Math.max(traitScale.minimum, Math.min(traitScale.maximum, score)),
                    draft.traits[key],
                  ) ?? 0,
              },
            });
          }}
        />
      </FormPanel>
    </>
  );
}
