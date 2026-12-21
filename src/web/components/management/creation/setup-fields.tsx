import { EcosystemField } from '#components/management/ecosystem-field';
import { DeleteAction } from '#components/management/editors/icon-action';
import { artworkCopy } from '#copy/en/artwork';
import { editorCopy } from '#copy/en/editors';
import type { LeagueCreation, CreationOptions } from '#models/league/creation';
import { SelectField } from '#components/ui/controls';
import { ClassificationField, MottoField } from '#components/management/classification-fields';
import { LogoField } from '#components/management/artwork/logo-field';
import { EditorDrillIn, useEditorNavigation } from '#components/management/editors/editor-dialog';
import { FormPanel } from '#components/management/forms';
import { managementCopy as copy } from '#copy/en/management';
import { creationCopy as create } from '#copy/en/creation';
import { generationLocaleGroups } from '#models/generation-locales';
import { localeGroupId } from '#helpers/generation/locale-groups';
import {
  isEligibleIsles,
  normalizeSeasonOptions,
  seasonPresetOptions,
} from '#helpers/league-season-eligibility';
import { MoonPlayingRules } from '#components/management/moon-playing-rules';

type Patch = (update: Partial<LeagueCreation>) => void;
export function CreationIdentity({
  value,
  patch,
  busy,
  changeEcosystem,
}: {
  value: LeagueCreation;
  patch: Patch;
  busy: (value: boolean) => void;
  changeEcosystem: (ecosystem: NonNullable<LeagueCreation['ecosystem']>) => void;
}) {
  return (
    <div
      className="management-fields management-wide"
      onChange={(event) => {
        const field = event.target as HTMLInputElement;
        if (field.name === 'classification')
          patch({ classification: field.value as LeagueCreation['classification'] });
        if (field.name === 'motto') patch({ motto: field.value });
      }}
    >
      <fieldset className="management-fields">
        <legend>{create.identity}</legend>
        <label>
          {copy.name}
          <input
            value={value.name}
            onChange={(event) => patch({ name: event.target.value })}
            maxLength={120}
          />
        </label>
        <ClassificationField value={value.classification} />
        <EcosystemField value={value.ecosystem} change={changeEcosystem} />
        <MottoField value={value.motto} />
      </fieldset>
      <fieldset className="management-fields">
        <legend>{create.branding}</legend>
        <label>
          {copy.leagueColor}
          <input
            type="color"
            value={value.color}
            onChange={(event) => patch({ color: event.target.value })}
          />
        </label>
        <SelectField
          label={copy.accent}
          value={value.accent}
          onChange={(event) => patch({ accent: event.target.value as LeagueCreation['accent'] })}
        >
          <option value="forest">{copy.forest}</option>
          <option value="coast">{copy.coast}</option>
        </SelectField>
        <label>
          <span>
            <input
              type="checkbox"
              checked={value.portraitCaps}
              onChange={(event) => patch({ portraitCaps: event.target.checked })}
            />{' '}
            {artworkCopy.caps}
          </span>
        </label>
        <label>
          <span>
            <input
              type="checkbox"
              checked={value.defaultLetterLogos ?? false}
              onChange={(event) => patch({ defaultLetterLogos: event.target.checked })}
            />{' '}
            {artworkCopy.defaultLetterLogos}
          </span>
        </label>
        <LogoField
          kind="league"
          identity={value}
          busy={busy}
          change={(logo) => patch({ logoId: logo?.id ?? null })}
        />
      </fieldset>
      <fieldset className="management-fields">
        <legend>{create.generationSettings}</legend>
        <SelectField
          label={copy.locale}
          value={localeGroupId(value.locale) ?? value.locale}
          onChange={(event) => patch({ locale: event.target.value })}
        >
          {generationLocaleGroups.map(({ id }) => (
            <option key={id} value={id}>
              {copy.generationLocaleGroups[id]}
            </option>
          ))}
        </SelectField>
        <label>
          {copy.seed}
          <input
            type="number"
            min={0}
            max={4294967295}
            value={value.seed}
            onChange={(event) =>
              patch({
                seed: event.target.valueAsNumber || 0,
                season: { ...value.season, seed: event.target.valueAsNumber || 0 },
              })
            }
          />
        </label>
      </fieldset>
    </div>
  );
}
export function CreationFormat({
  value,
  patch,
  options,
}: {
  value: LeagueCreation;
  patch: Patch;
  options: CreationOptions;
}) {
  const season = value.season;
  const sizes = value.divisions.map(
    ({ id }) => value.teams.filter(({ divisionId }) => divisionId === id).length,
  );
  const presets = seasonPresetOptions(sizes, Boolean(season.partner));
  const selected = normalizeSeasonOptions(
    sizes,
    season.preset,
    season.mode,
    Boolean(season.partner),
  );
  const update = (next: Partial<LeagueCreation['season']>) => {
    const candidate = { ...season, ...next };
    const options = normalizeSeasonOptions(
      sizes,
      candidate.preset,
      candidate.mode,
      Boolean(candidate.partner),
    );
    patch({
      season: {
        ...candidate,
        ...options,
        openingDate: options.mode === 'real-time' ? candidate.openingDate : '',
      },
    });
  };
  return (
    <div className="management-fields management-wide">
      <fieldset className="management-fields">
        <legend>{create.seasonFormat}</legend>
        <SelectField
          label={copy.seasonLength}
          value={selected.preset}
          onChange={(event) => update({ preset: event.target.value as typeof season.preset })}
        >
          <option value="full">{copy.full}</option>
          {presets.includes('short') && <option value="short">{copy.short}</option>}
          {presets.includes('quarter') && <option value="quarter">{copy.quarter}</option>}
        </SelectField>
        <SelectField
          label={copy.mode}
          value={selected.mode}
          onChange={(event) =>
            update({ mode: event.target.value as typeof season.mode, openingDate: '' })
          }
        >
          {(['constant', 'real-time', 'monthly'] as const).map((mode) => (
            <option
              value={mode}
              key={mode}
              disabled={mode === 'real-time' && isEligibleIsles(sizes)}
            >
              {copy.modeLabels[mode]}
            </option>
          ))}
        </SelectField>
        {season.mode === 'real-time' && (
          <label>
            {copy.openingDate}
            <input
              type="date"
              value={season.openingDate}
              onChange={(event) => update({ openingDate: event.target.value })}
            />
          </label>
        )}
        <SelectField
          label={copy.partner}
          value={season.partner}
          onChange={(event) => {
            const partner = options.partners.find(({ id }) => id === event.target.value);
            patch({
              partnerRevision: partner?.revision,
              season: {
                ...season,
                partner: event.target.value,
                ...(partner && {
                  preset: partner.preset,
                  mode: partner.mode,
                  openingDate: partner.openingDate,
                }),
              },
            });
          }}
        >
          <option value="">{copy.standalone}</option>
          {options.partners.map((partner) => (
            <option key={partner.id} value={partner.id}>
              {partner.name}
            </option>
          ))}
        </SelectField>
      </fieldset>
      <fieldset className="management-fields">
        <legend>{create.playingRules}</legend>
        <label>
          <span>
            <input
              type="checkbox"
              checked={Boolean(season.rules.allStarGame)}
              onChange={(event) =>
                update({ rules: { ...season.rules, allStarGame: event.target.checked } })
              }
            />{' '}
            {copy.allStarGame}
          </span>
        </label>
        {(
          ['designatedHitter', 'regularSeasonAutomaticRunner', 'postseasonAutomaticRunner'] as const
        ).map((field) => (
          <label key={field}>
            <span>
              <input
                type="checkbox"
                checked={season.rules[field]}
                onChange={(event) => {
                  const checked = event.target.checked;
                  update({
                    rules: {
                      ...season.rules,
                      [field]: checked,
                      ...(field === 'designatedHitter' &&
                        !checked && {
                          generalDesignatedHitter: false,
                        }),
                      ...(field === 'designatedHitter' &&
                        checked && {
                          continuousBattingOrder: false,
                        }),
                    },
                  });
                }}
              />{' '}
              {field === 'designatedHitter'
                ? copy.dh
                : field === 'regularSeasonAutomaticRunner'
                  ? copy.regularRunner
                  : copy.postseasonRunner}
            </span>
          </label>
        ))}
        <label>
          {copy.emergencyPitchingMargin}
          <input
            type="number"
            min={1}
            max={30}
            value={season.rules.emergencyPitchingMargin ?? 8}
            onChange={(event) =>
              update({
                rules: {
                  ...season.rules,
                  emergencyPitchingMargin: event.target.valueAsNumber || 8,
                },
              })
            }
          />
        </label>
      </fieldset>
      {value.classification === 'moon' && (
        <MoonPlayingRules rules={season.rules} onChange={(rules) => update({ rules })} />
      )}
      <fieldset className="management-fields">
        <legend>{copy.divisions}</legend>
        <div className="management-wide">
          {value.divisions.map((division) => (
            <div className="editor-row" key={division.id}>
              <span>{division.name}</span>
              <EditorDrillIn
                id={`setup-division-${division.id}`}
                title={division.name || copy.divisions}
              >
                <DivisionEditor
                  name={division.name}
                  save={(name) =>
                    patch({
                      divisions: value.divisions.map((entry) =>
                        entry.id === division.id ? { ...entry, name } : entry,
                      ),
                    })
                  }
                />
              </EditorDrillIn>
              <DeleteAction
                label={create.remove}
                disabled={
                  value.divisions.length <= 2 ||
                  value.teams.some((team) => team.divisionId === division.id)
                }
                onClick={() => {
                  if (window.confirm(create.confirmRemove))
                    patch({
                      divisions: value.divisions.filter((entry) => entry.id !== division.id),
                    });
                }}
              />
            </div>
          ))}
          <button
            type="button"
            disabled={value.divisions.length >= 4}
            onClick={() =>
              patch({
                divisions: [
                  ...value.divisions,
                  {
                    id: crypto.randomUUID(),
                    name: copy.divisionNumber(value.divisions.length + 1),
                  },
                ],
              })
            }
          >
            {create.addDivision}
          </button>
        </div>
      </fieldset>
    </div>
  );
}
function DivisionEditor({ name, save }: { name: string; save: (name: string) => void }) {
  const editor = useEditorNavigation();
  return (
    <FormPanel
      action={editorCopy.done}
      submit={(fields) => {
        save(String(fields.get('name')));
        editor?.saved();
      }}
    >
      <label>
        {copy.name}
        <input name="name" defaultValue={name} maxLength={120} required />
      </label>
    </FormPanel>
  );
}
