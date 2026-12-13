import { useState } from 'react';
import { FilterBar, SelectField } from '#components/ui/controls';
import { exhibitionCopy as copy } from '#copy/en/exhibition';
import { gameModifierKinds } from '#models/game-modifiers';
import type { ExhibitionSelection, ExhibitionSetup } from '#models/exhibition-setup';
import { useExhibitionPreview } from '#hooks/use-exhibition-preview';
import { LoadingStatus } from '#components/ui/loading-status';
import { ExhibitionMatchup } from './exhibition-matchup.tsx';
import '#styles/game/exhibition-setup.css';

export function ExhibitionSetupControls({
  setup,
  disabled,
  starting,
  start,
}: {
  setup: ExhibitionSetup;
  disabled: boolean;
  starting: boolean;
  start: (selection?: ExhibitionSelection) => void;
}) {
  const [selection, setSelection] = useState<ExhibitionSelection | undefined>(
    setup.away && setup.home
      ? {
          away: setup.away,
          home: setup.home,
          designatedHitter: setup.designatedHitter,
          regulationInnings: 9,
          modifier: 'none',
        }
      : undefined,
  );
  const eligible = (dh: boolean) =>
    setup.teams.filter((team) => (dh ? team.designatedHitter : team.pitchersBat));
  const teams = selection ? eligible(selection.designatedHitter) : [];
  const preview = useExhibitionPreview(selection);
  function setDh(designatedHitter: boolean) {
    if (!selection) return;
    const choices = eligible(designatedHitter);
    const away = choices.some((team) => team.id === selection.away)
      ? selection.away
      : choices[0].id;
    const home = choices.some((team) => team.id === selection.home && team.id !== away)
      ? selection.home
      : choices.find((team) => team.id !== away)!.id;
    setSelection({ ...selection, away, home, designatedHitter });
  }
  return (
    <>
      {selection && (
        <>
          <FilterBar>
            <SelectField
              label={copy.awayTeam}
              value={selection.away}
              onChange={(event) => setSelection({ ...selection, away: event.target.value })}
            >
              {teams.map((team) => (
                <option key={team.id} value={team.id} disabled={team.id === selection.home}>
                  {team.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label={copy.homeTeam}
              value={selection.home}
              onChange={(event) => setSelection({ ...selection, home: event.target.value })}
            >
              {teams.map((team) => (
                <option key={team.id} value={team.id} disabled={team.id === selection.away}>
                  {team.name}
                </option>
              ))}
            </SelectField>
          </FilterBar>
          <FilterBar>
            <SelectField
              label={copy.gameModifier}
              value={selection.modifier}
              onChange={(event) => {
                const modifier =
                  event.target.value === 'none'
                    ? 'none'
                    : gameModifierKinds.find((kind) => kind === event.target.value);
                if (modifier) setSelection({ ...selection, modifier });
              }}
            >
              <option value="none">{copy.noModifier}</option>
              {gameModifierKinds.map((kind) => (
                <option key={kind} value={kind}>
                  {copy.modifierNames[kind]}
                </option>
              ))}
            </SelectField>
            <SelectField
              label={copy.innings}
              value={selection.regulationInnings}
              onChange={(event) =>
                setSelection({ ...selection, regulationInnings: Number(event.target.value) })
              }
            >
              {Array.from({ length: 9 }, (_, index) => index + 1).map((innings) => (
                <option key={innings} value={innings}>
                  {innings}
                </option>
              ))}
            </SelectField>
            <SelectField
              label={copy.designatedHitter}
              value={String(selection.designatedHitter)}
              onChange={(event) => setDh(event.target.value === 'true')}
            >
              <option value="true" disabled={eligible(true).length < 2}>
                {copy.on}
              </option>
              <option value="false" disabled={eligible(false).length < 2}>
                {copy.off}
              </option>
            </SelectField>
          </FilterBar>
        </>
      )}
      <button
        type="button"
        disabled={disabled || Boolean(selection && preview.state.status !== 'ready')}
        onClick={() => start(selection)}
      >
        {starting ? copy.starting : copy.start}
      </button>
      {selection &&
        (preview.state.status === 'ready' ? (
          <ExhibitionMatchup preview={preview.state.value} />
        ) : preview.state.status === 'error' ? (
          <p role="alert">
            {copy.previewError} <button onClick={preview.retry}>{copy.retry}</button>
          </p>
        ) : (
          <LoadingStatus>{copy.loading}</LoadingStatus>
        ))}
    </>
  );
}
