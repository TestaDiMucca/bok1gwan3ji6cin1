import type { PlayerTimeView } from '#models/time-progression';
import { editorCopy as copy } from '#copy/en/editors';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import { EditorSection } from '#components/management/editors/editor-section';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';
import { FormPanel, ReadStatus, SaveStatus } from '#components/management/forms';
import { TimeDetails, timeSkillLabel } from './time-details.tsx';

export function TimeEditor({ id }: { id: string }) {
  const path = `/api/manage/players/${encodeURIComponent(id)}/time`;
  const read = useManagementRead<PlayerTimeView>(path);
  const data = read.data;
  return data ? (
    <EditorSection
      title={copy.timeProgression}
      summary={<TimeDetails data={data} />}
      disabled={read.refreshing}
    >
      <TimeForm
        key={JSON.stringify(data.revision)}
        data={data}
        path={path}
        refresh={read.refresh}
      />
    </EditorSection>
  ) : (
    <ReadStatus error={read.error} retry={read.refresh} />
  );
}

function TimeForm({
  data,
  path,
  refresh,
}: {
  data: PlayerTimeView;
  path: string;
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const editor = useEditorNavigation();
  async function save(values: FormData) {
    const overrides = Object.fromEntries(
      data.skills.flatMap(({ key }) => {
        const value = String(values.get(key) ?? '').trim();
        return value === '' ? [] : [[key, Number(value)]];
      }),
    );
    const burden = String(values.get('burden') ?? '').trim();
    const result = await form.write(path, 'PUT', {
      age: Number(values.get('age')),
      potential: Number(values.get('potential')),
      readiness: Number(values.get('readiness')),
      peak: Number(values.get('peak')),
      burdenOverride: burden === '' ? null : Number(burden),
      overrides,
      correctRetired: values.get('correctRetired') === 'on',
      revision: data.revision,
    });
    if (result.ok) {
      refresh();
      editor?.saved();
    }
  }
  return (
    <FormPanel
      submit={(values) => void save(values)}
      pending={form.pending}
      status={<SaveStatus {...form} />}
    >
      <>
        {(
          [
            ['age', copy.age, data.age, 18, 120, 1],
            ['potential', copy.potential, data.potential, 0, 1, 'any'],
            ['readiness', copy.readiness, data.readiness, -0.5, 0.25, 'any'],
            ['peak', copy.peak, data.peak, -0.5, 0.25, 'any'],
            ['burden', copy.injuryBurden, data.burdenOverride ?? '', 0, 1, 'any'],
          ] as const
        ).map(([name, label, value, min, max, step]) => (
          <label key={name}>
            {label}
            <input
              name={name}
              type="number"
              min={min}
              max={max}
              step={step}
              defaultValue={value}
              required={name !== 'burden'}
            />
          </label>
        ))}
      </>
      <h3 className="management-wide">{copy.adminOverride}</h3>
      <>
        {data.skills.map(({ key, override, computed }) => (
          <label key={key}>
            {timeSkillLabel(key)}
            <input
              name={key}
              type="number"
              min={-1}
              max={1}
              step="any"
              defaultValue={override ?? ''}
              placeholder={String(Number(computed.toFixed(3)))}
            />
          </label>
        ))}
      </>
      {data.retired && (
        <label className="checkbox-field">
          <input name="correctRetired" type="checkbox" required />
          {copy.correctRetired}
        </label>
      )}
    </FormPanel>
  );
}
