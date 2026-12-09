import { SelectField } from '#components/ui/controls';
import { artworkCopy } from '#copy/en/artwork';
import { portraitCopy as copy } from '#copy/en/portraits';
import {
  hairColors,
  pickPortraitOption,
  portraitOptions,
  portraitSlots,
  skinTones,
  type PortraitRecipe,
  type PortraitSlot,
} from '#data/portraits/catalog';
import { portraitCatalog } from '../../assets/portraits/catalog.ts';
import { PalettePicker } from './palette-picker.tsx';

const slots = Object.keys(portraitSlots) as PortraitSlot[];
const labels: Readonly<Record<PortraitSlot, Readonly<Record<string, string>>>> = copy.options;

export function LayerControls({
  recipe,
  change,
  managed = false,
  clubJersey = false,
}: {
  recipe: PortraitRecipe;
  change: (recipe: PortraitRecipe) => void;
  managed?: boolean;
  clubJersey?: boolean;
}) {
  return (
    <>
      <fieldset className="portrait-fieldset">
        <legend>{copy.layers}</legend>
        <div className="portrait-layer-fields">
          {slots
            .filter((key) => (!managed || key !== 'cap') && (!clubJersey || key !== 'jersey'))
            .map((key) => {
              const options = portraitOptions(portraitCatalog, key);
              const alternatives = options.filter((option) => option !== recipe[key]);
              return (
                <div key={key} className={managed ? 'portrait-reroll-row' : undefined}>
                  <SelectField
                    label={copy.fields[key]}
                    value={recipe[key]}
                    onChange={(event) => change({ ...recipe, [key]: event.target.value })}
                  >
                    {options.map((option) => (
                      <option key={option} value={option}>
                        {option === 'none'
                          ? copy.none
                          : (labels[key][option] ?? copy.variant(option))}
                      </option>
                    ))}
                  </SelectField>
                  {managed && alternatives.length > 0 && (
                    <button
                      type="button"
                      aria-label={artworkCopy.reroll(copy.fields[key])}
                      onClick={() =>
                        change({
                          ...recipe,
                          [key]: pickPortraitOption(key, alternatives, Math.random),
                        })
                      }
                    >
                      {copy.reroll}
                    </button>
                  )}
                </div>
              );
            })}
        </div>
      </fieldset>
      <PalettePicker
        legend={copy.skinTone}
        tones={skinTones}
        labels={copy.skin}
        selected={recipe.skinTone}
        change={(skinTone) => change({ ...recipe, skinTone })}
      />
      <PalettePicker
        legend={copy.hairColor}
        tones={hairColors}
        labels={copy.hair}
        selected={recipe.hairColor}
        change={(hairColor) => change({ ...recipe, hairColor })}
      />
    </>
  );
}
