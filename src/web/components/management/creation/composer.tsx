import { DeleteAction } from '#components/management/editors/icon-action';
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate } from 'react-router';
import type {
  CreationOptions,
  CreationRecord,
  CreationTeam,
  LeagueCreation,
} from '#models/league/creation';
import type { ManagedLeague } from '#models/management';
import { emptyLeagueCreation } from '#data/generation/creation-defaults';
import { generateClubColors } from '#data/generation/club-colors';
import { useManagementWrite } from '#hooks/use-management';
import { ActionExplanation, FormPanel, SaveStatus } from '#components/management/forms';
import { EditorDrillIn, useEditorNavigation } from '#components/management/editors/editor-dialog';
import { ControlRow, SelectField } from '#components/ui/controls';
import { creationCopy as copy } from '#copy/en/creation';
import { managementCopy } from '#copy/en/management';
import { classificationCopy } from '#copy/en/classification';
import { CreationIdentity, CreationFormat } from './setup-fields.tsx';
import { CreationTeamEditor } from './team-editor.tsx';
import { CreationRosterEditor } from './roster-editor.tsx';
import { normalizeSeasonOptions } from '#helpers/league-season-eligibility';

const path = '/api/manage/league-creations';

function actionBlockReason(uploading: boolean, pending: boolean, sections: string[]) {
  if (uploading) return copy.waitForUpload;
  if (pending) return copy.waitForRequest;
  return sections.length ? copy.finishSections(sections) : undefined;
}

export function CreationComposer({
  initial,
  options: initialOptions,
  saved,
  onCreated,
  partnerId,
}: {
  initial?: CreationRecord;
  options: CreationOptions;
  saved: () => void;
  onCreated: (league: ManagedLeague) => void;
  partnerId?: string;
}) {
  const [id] = useState(() => initial?.id ?? crypto.randomUUID());
  const [revision, setRevision] = useState(initial?.revision ?? 0);
  const [value, setValue] = useState(() => {
    const config = initial?.configuration ?? emptyLeagueCreation(id, initialOptions.worldRevision);
    const partner = initialOptions.partners.find((entry) => entry.id === partnerId);
    const selected =
      partner && !initial
        ? {
            ...config,
            partnerRevision: partner.revision,
            season: {
              ...config.season,
              partner: partner.id,
              preset: partner.preset,
              mode: partner.mode,
              openingDate: partner.openingDate,
            },
          }
        : config;
    const options = normalizeSeasonOptions(
      selected.divisions.map(
        ({ id }) => selected.teams.filter(({ divisionId }) => divisionId === id).length,
      ),
      selected.season.preset,
      selected.season.mode,
      Boolean(selected.season.partner),
    );
    return {
      ...selected,
      season: {
        ...selected.season,
        ...options,
        openingDate: options.mode === 'real-time' ? selected.season.openingDate : '',
      },
    };
  });
  const [options, setOptions] = useState(initialOptions);
  const [mode, setMode] = useState<'direct' | 'wizard'>('direct'),
    [step, setStep] = useState(0);
  const [template, setTemplate] = useState(
    initialOptions.partners.find((entry) => entry.id === partnerId)?.template ?? 'continental',
  );
  const [uploading, setUploading] = useState(false);
  const submitting = useRef(false);
  const generation = useRef(0);
  const form = useManagementWrite(),
    editor = useEditorNavigation(),
    navigate = useNavigate();
  const childDirty = editor?.hasOtherEdits('root') ?? false;
  const pending = form.pending || uploading;
  const dirtySections = editor?.dirtySections('root') ?? [];
  const disabledReason = actionBlockReason(uploading, form.pending, dirtySections);
  const visible = (index: number) => mode === 'direct' || step === index;
  function patch(next: Partial<LeagueCreation>) {
    generation.current++;
    setValue((current) => {
      const updated = { ...current, ...next };
      const clearedMoonRules =
        current.classification === 'moon' &&
        next.classification !== undefined &&
        next.classification !== 'moon';
      if (clearedMoonRules)
        updated.season = {
          ...updated.season,
          rules: {
            ...updated.season.rules,
            regulationInnings: 9,
            mercyRule: undefined,
            generalDesignatedHitter: undefined,
            continuousBattingOrder: undefined,
          },
        };
      const options = normalizeSeasonOptions(
        updated.divisions.map(
          ({ id }) => updated.teams.filter(({ divisionId }) => divisionId === id).length,
        ),
        updated.season.preset,
        updated.season.mode,
        Boolean(updated.season.partner),
      );
      return {
        ...updated,
        season: {
          ...updated.season,
          ...options,
          openingDate: options.mode === 'real-time' ? updated.season.openingDate : '',
        },
      };
    });
    editor?.markRoot();
  }
  const teamSaved = (team: CreationTeam) =>
    patch({ teams: value.teams.map((entry) => (entry.id === team.id ? team : entry)) });
  async function changeEcosystem(ecosystem: NonNullable<LeagueCreation['ecosystem']>) {
    if (ecosystem === value.ecosystem) return;
    if (!value.teams.length) {
      patch({ ecosystem });
      return;
    }
    if (!window.confirm(copy.confirmRoster)) return;
    const submitted = generation.current;
    const result = await form.write<LeagueCreation>(`${path}/rosters-preview`, 'POST', {
      configuration: { ...value, ecosystem },
    });
    if (result.ok && generation.current === submitted)
      patch({ ecosystem, teams: result.result.teams });
  }
  async function generate() {
    if (value.teams.length && !window.confirm(copy.confirmGenerate)) return;
    const submitted = generation.current;
    const result = await form.write<LeagueCreation>(`${path}/preview`, 'POST', {
      id,
      seed: value.seed,
      template,
      locale: value.locale,
      name: value.name,
      classification: value.classification,
      ecosystem: value.ecosystem,
      partnerLeagueId: value.season.partner || undefined,
      partnerRevision: value.partnerRevision,
    });
    if (result.ok && generation.current === submitted)
      patch({
        ...result.result,
        motto: value.motto,
        color: value.color,
        accent: value.accent,
        logoId: value.logoId,
        portraitCaps: value.portraitCaps,
        defaultLetterLogos: value.defaultLetterLogos,
        season: value.season,
      });
  }
  async function saveDraft() {
    if (submitting.current) return;
    submitting.current = true;
    try {
      const result = await form.write<CreationRecord>(`${path}/${id}`, 'PUT', {
        revision,
        configuration: value,
      });
      if (result.ok) {
        setRevision(result.result.revision);
        saved();
        editor?.finish();
      }
    } finally {
      submitting.current = false;
    }
  }
  async function complete() {
    if (submitting.current) return;
    submitting.current = true;
    try {
      const result = await form.write<ManagedLeague>(`${path}/${id}/complete`, 'POST', {
        revision,
        configuration: value,
      });
      if (result.ok) {
        saved();
        onCreated(result.result);
        flushSync(() => editor?.finish());
        void navigate(`/manage/leagues/${result.result.id}`);
      }
    } finally {
      submitting.current = false;
    }
  }
  async function refreshChoices() {
    const submitted = generation.current;
    const result = await form.write<CreationOptions>(`${path}/options`, 'GET', undefined);
    if (!result.ok || generation.current !== submitted) return;
    setOptions(result.result);
    patch({
      worldRevision: result.result.worldRevision,
      partnerRevision: result.result.partners.find((entry) => entry.id === value.season.partner)
        ?.revision,
      teams: value.teams.map((team) => ({
        ...team,
        cityRevision: result.result.cities.find((city) => city.id === team.cityId)?.revision,
        managerRevision: result.result.managers.find((manager) => manager.id === team.managerId)
          ?.revision,
      })),
    });
  }
  async function addTeam() {
    if (value.divisions.length === 1 && value.teams.length >= 6) return;
    const submitted = generation.current;
    const teamId = crypto.randomUUID();
    const team: CreationTeam = {
      id: teamId,
      divisionId: value.divisions[0].id,
      name: '',
      abbreviation: '',
      park: '',
      parkId: null,
      motto: '',
      cityId: '',
      style: 'balanced',
      logoId: null,
      capStyle: '1',
      jerseyStyle: '1',
      generation: 0,
      players: [],
      ...generateClubColors(Math.random),
    };
    const candidate = { ...value, teams: [...value.teams, team] };
    const result = await form.write<CreationTeam>(`${path}/team-preview`, 'POST', {
      teamId,
      configuration: candidate,
    });
    if (result.ok && generation.current === submitted)
      patch({ teams: [...value.teams, result.result] });
  }
  return (
    <FormPanel
      title={managementCopy.createLeague}
      noValidate
      submit={() => void complete()}
      submitDisabled={childDirty}
      submitDisabledReason={disabledReason}
      action={copy.complete}
      pending={pending}
      secondaryAction={
        <>
          <ActionExplanation reason={disabledReason}>
            <button type="button" disabled={pending || childDirty} onClick={() => void saveDraft()}>
              {copy.saveDraft}
            </button>
          </ActionExplanation>
          {mode === 'wizard' && (
            <>
              <button
                type="button"
                disabled={step === 0}
                onClick={() => setStep((value) => value - 1)}
              >
                {copy.previous}
              </button>
              <button
                type="button"
                disabled={step === 3}
                onClick={() => setStep((value) => value + 1)}
              >
                {copy.next}
              </button>
            </>
          )}
        </>
      }
      status={<SaveStatus pending={form.pending} error={form.error} />}
    >
      <fieldset className="management-wide management-fields">
        <legend>{copy.setup}</legend>
        <ControlRow className="management-wide">
          <SelectField
            label={copy.presentation}
            value={mode}
            onChange={(event) => setMode(event.target.value as typeof mode)}
          >
            <option value="direct">{copy.direct}</option>
            <option value="wizard">{copy.wizard}</option>
          </SelectField>
          <button type="button" onClick={() => void refreshChoices()}>
            {copy.choices}
          </button>
          <SelectField
            label={managementCopy.template}
            value={template}
            onChange={(event) => setTemplate(event.target.value as typeof template)}
          >
            <option value="continental">{managementCopy.continental}</option>
            <option value="coastal">{managementCopy.coastal}</option>
            <option value="isles">{managementCopy.isles}</option>
            <option value="empty">{managementCopy.empty}</option>
          </SelectField>
          <ActionExplanation reason={childDirty ? disabledReason : undefined}>
            <button type="button" disabled={childDirty} onClick={() => void generate()}>
              {copy.generate}
            </button>
          </ActionExplanation>
        </ControlRow>
      </fieldset>
      {childDirty && (
        <p className="management-wide" role="status">
          {copy.finishSections(dirtySections)}
        </p>
      )}
      {mode === 'wizard' && (
        <nav className="management-wide management-inline" aria-label={copy.presentation}>
          {copy.steps.map((title, index) => (
            <button
              type="button"
              key={title}
              aria-current={step === index ? 'step' : undefined}
              onClick={() => setStep(index)}
            >
              {index + 1}. {title}
            </button>
          ))}
        </nav>
      )}
      <section
        className="management-wide creation-section"
        aria-label={copy.steps[0]}
        hidden={!visible(0)}
      >
        <h3>{copy.steps[0]}</h3>
        <CreationIdentity
          value={value}
          patch={patch}
          busy={setUploading}
          changeEcosystem={(ecosystem) => void changeEcosystem(ecosystem)}
        />
      </section>
      <section
        className="management-wide creation-section"
        aria-label={copy.steps[1]}
        hidden={!visible(1)}
      >
        <h3>{copy.steps[1]}</h3>
        <CreationFormat value={value} patch={patch} options={options} />
      </section>
      <section
        className="management-wide creation-section"
        aria-label={copy.steps[2]}
        hidden={!visible(2)}
      >
        <h3>{copy.steps[2]}</h3>
        <button
          type="button"
          disabled={
            value.teams.length >= 24 ||
            value.divisions.length === 0 ||
            (value.divisions.length === 1 && value.teams.length >= 6)
          }
          onClick={() => void addTeam()}
        >
          {copy.addTeam}
        </button>
        {!value.teams.length && <p>{copy.noTeams}</p>}
        <ul className="management-list">
          {value.teams.map((team) => (
            <li key={team.id}>
              <span className="creation-team-identity">
                <span>
                  {team.name || copy.editTeam}
                  {team.abbreviation && (
                    <span className="management-subtext"> ({team.abbreviation})</span>
                  )}
                </span>
                <span className="management-subtext">
                  {copy.teamPlacement(
                    options.cities.find((city) => city.id === team.cityId)?.name ??
                      copy.unassignedCity,
                    value.divisions.find((division) => division.id === team.divisionId)?.name ??
                      copy.unassignedDivision,
                  )}
                </span>
              </span>
              <EditorDrillIn
                id={`setup-team-${team.id}`}
                title={copy.editTeam}
                detail={copy.clubSection(copy.editTeam, team.name || copy.unnamed)}
              >
                <CreationTeamEditor
                  key={team.generation}
                  team={team}
                  config={value}
                  options={options}
                  save={teamSaved}
                />
              </EditorDrillIn>
              <EditorDrillIn
                id={`setup-roster-${team.id}`}
                title={copy.editRoster}
                detail={copy.clubSection(copy.editRoster, team.name || copy.unnamed)}
                label={copy.editStaff}
              >
                <CreationRosterEditor
                  team={team}
                  config={value}
                  options={options}
                  save={teamSaved}
                />
              </EditorDrillIn>
              <ActionExplanation reason={childDirty ? disabledReason : undefined}>
                <DeleteAction
                  label={copy.remove}
                  disabled={childDirty}
                  onClick={() => {
                    if (window.confirm(copy.confirmRemove))
                      patch({ teams: value.teams.filter((entry) => entry.id !== team.id) });
                  }}
                />
              </ActionExplanation>
            </li>
          ))}
        </ul>
      </section>
      <section
        className="management-wide creation-section"
        aria-label={copy.steps[3]}
        hidden={!visible(3)}
      >
        <h3>{copy.steps[3]}</h3>
        <fieldset className="management-fields">
          <legend>{copy.summary}</legend>
          <dl className="creation-summary management-wide">
            <div>
              <dt>{managementCopy.name}</dt>
              <dd>{value.name || copy.unnamed}</dd>
            </div>
            <div>
              <dt>{classificationCopy.label}</dt>
              <dd>{classificationCopy.classes[value.classification]}</dd>
            </div>
            <div>
              <dt>{managementCopy.seasonLength}</dt>
              <dd>{managementCopy[value.season.preset]}</dd>
            </div>
            <div>
              <dt>{managementCopy.mode}</dt>
              <dd>{managementCopy.modeLabels[value.season.mode]}</dd>
            </div>
            <div>
              <dt>{copy.clubCount}</dt>
              <dd>{value.teams.length}</dd>
            </div>
          </dl>
        </fieldset>
        <fieldset className="management-fields">
          <legend>{managementCopy.divisions}</legend>
          <ul className="management-list management-wide">
            {value.divisions.map((division) => (
              <li key={division.id}>
                <strong>{division.name}</strong>
                <span className="management-subtext">
                  {value.teams
                    .filter((team) => team.divisionId === division.id)
                    .map((team) => team.name)
                    .join(', ')}
                </span>
              </li>
            ))}
          </ul>
        </fieldset>
      </section>
    </FormPanel>
  );
}
