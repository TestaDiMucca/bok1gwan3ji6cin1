import { creationCopy as create } from '#copy/en/creation';
import { useState } from 'react';
import { useDebouncedValue } from '#hooks/use-debounced-value';
import type { CreationOptions, CreationTeam, LeagueCreation } from '#models/league/creation';
import type { ManagedTeam } from '#models/management';
import { ClubFields } from '#components/management/club-fields';
import { UniformFields } from '#components/management/artwork/uniform-fields';
import { LogoField, suggestedClubColors } from '#components/management/artwork/logo-field';
import { FormPanel } from '#components/management/forms';
import { SelectField } from '#components/ui/controls';
import { AccordionGroup, AccordionSection } from '#components/ui/accordion';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';
import { managementCopy as copy } from '#copy/en/management';
import { editorCopy } from '#copy/en/editors';
import { randomFor } from '#helpers/generation/selection';
import { generateParkProposal } from '#data/generation/park-venues';
import { useManagementWrite } from '#hooks/use-management';
import { SaveStatus } from '#components/management/forms';

export function CreationTeamEditor({
  team,
  config,
  options,
  save,
}: {
  team: CreationTeam;
  config: LeagueCreation;
  options: CreationOptions;
  save: (team: CreationTeam) => void;
}) {
  const editor = useEditorNavigation();
  const form = useManagementWrite();
  const [logoId, setLogoId] = useState(team.logoId),
    [uploading, setUploading] = useState(false);
  const [name, setName] = useState(team.name);
  const debouncedName = useDebouncedValue(name);
  const [colors, setColors] = useState({
    primaryColor: team.primaryColor,
    secondaryColor: team.secondaryColor,
  });
  const managed: ManagedTeam = {
    ...team,
    revision: 0,
    leagueId: '',
    portraitCaps: config.portraitCaps,
    classification: config.classification,
  };
  async function regenerate() {
    if (!window.confirm(create.confirmClub)) return;
    const result = await form.write<CreationTeam>(
      '/api/manage/league-creations/club-preview',
      'POST',
      { teamId: team.id, configuration: config },
    );
    if (result.ok) {
      save(result.result);
      editor?.saved();
    }
  }
  function done(fields: FormData) {
    const cityId = String(fields.get('cityId'));
    const parkId = String(fields.get('parkId')) || null;
    const selectedPark = options.parks.find((park) => park.id === parkId && park.cityId === cityId);
    const city = options.cities.find((entry) => entry.id === cityId);
    save({
      ...team,
      name: String(fields.get('name')),
      abbreviation: String(fields.get('abbreviation')),
      park: selectedPark?.name ?? `${city?.name ?? ''} Ballpark`,
      parkId: selectedPark?.id ?? null,
      parkRevision: selectedPark?.revision,
      parkProposal:
        selectedPark || !city
          ? undefined
          : cityId === team.cityId && team.parkProposal
            ? team.parkProposal
            : generateParkProposal(city.tier, randomFor(config.seed, `park-walls/${team.id}`), {
                world: String(config.seed),
                park: team.id,
              }),
      motto: String(fields.get('motto')),
      divisionId: String(fields.get('divisionId')),
      cityId,
      cityRevision: options.cities.find(({ id }) => id === cityId)?.revision,
      logoId,
      ...colors,
      capStyle: fields.get('capStyle') as CreationTeam['capStyle'],
      jerseyStyle: fields.get('jerseyStyle') as CreationTeam['jerseyStyle'],
      style: fields.get('style') as CreationTeam['style'],
    });
    editor?.saved();
  }
  return (
    <FormPanel
      title={copy.clubSettings}
      action={editorCopy.done}
      submit={done}
      pending={uploading || form.pending}
      secondaryAction={
        <button type="button" onClick={() => void regenerate()}>
          {create.regenerateClub}
        </button>
      }
      status={<SaveStatus error={form.error} pending={form.pending} />}
    >
      <ClubFields
        club={managed}
        onNameChange={setName}
        cities={options.cities}
        parks={options.parks}
        colors={colors}
        changeColors={setColors}
        division={
          <SelectField label={copy.division} name="divisionId" defaultValue={team.divisionId}>
            {config.divisions.map((division) => (
              <option value={division.id} key={division.id}>
                {division.name}
              </option>
            ))}
          </SelectField>
        }
      />
      <SelectField label={create.style} name="style" defaultValue={team.style}>
        {(['balanced', 'contact', 'power', 'groundBall', 'strikeout'] as const).map((style) => (
          <option key={style} value={style}>
            {create.styles[style]}
          </option>
        ))}
      </SelectField>
      <AccordionGroup>
        <AccordionSection title={editorCopy.artwork}>
          <UniformFields uniform={managed} colors={colors} />
          <LogoField
            kind="club"
            identity={{
              ...colors,
              logoId,
              letterName: config.defaultLetterLogos && !logoId ? debouncedName : undefined,
            }}
            busy={setUploading}
            change={(artwork) => {
              setLogoId(artwork?.id ?? null);
              if (artwork) setColors(suggestedClubColors(artwork.colors));
              editor?.mark(true);
            }}
          />
        </AccordionSection>
      </AccordionGroup>
    </FormPanel>
  );
}
