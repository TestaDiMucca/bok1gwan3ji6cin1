import type { ReactNode } from 'react';
import { ageOverlayStyles, type AgeOverlayStyle } from '#models/artwork';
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
  type PortraitPool,
  type PortraitSlot,
} from '#data/portraits/catalog';
import { nonPlayerCatalogs, portraitCatalogs } from '../../assets/portraits/catalog.ts';
import { PalettePicker } from './palette-picker.tsx';

const slots = Object.keys(portraitSlots) as PortraitSlot[];
const labels: Record<
  PortraitPool,
  Partial<Record<PortraitSlot, Readonly<Record<string, string>>>>
> = {
  m: copy.options,
  f: copy.femaleOptions,
};

export function LayerControls({
  recipe,
  change,
  managed = false,
  clubJersey = false,
  ageOverlay,
  pool = 'm',
  alternate,
  extended = false,
  optionsFor,
  optionLabels,
  children,
}: {
  recipe: PortraitRecipe;
  change: (recipe: PortraitRecipe) => void;
  managed?: boolean;
  clubJersey?: boolean;
  ageOverlay?: { value: AgeOverlayStyle; change: (value: AgeOverlayStyle) => void };
  pool?: PortraitPool;
  extended?: boolean;
  optionsFor?: (slot: PortraitSlot) => readonly string[];
  optionLabels?: Partial<Record<PortraitSlot, Readonly<Record<string, string>>>>;
  children?: ReactNode;
  alternate?: Partial<
    Record<PortraitSlot, { label: string; choices: Readonly<Record<string, string>> }>
  >;
}) {
  return (
    <>
      <fieldset className="portrait-fieldset">
        <legend>{copy.layers}</legend>
        <div className="portrait-layer-fields">
          {ageOverlay && (
            <div className={managed ? 'portrait-reroll-row' : undefined}>
              <SelectField
                label={copy.ageLines}
                aria-label={copy.ageLines}
                value={ageOverlay.value}
                onChange={(event) =>
                  ageOverlay.change(Number(event.target.value) as AgeOverlayStyle)
                }
              >
                {ageOverlayStyles.map((value) => (
                  <option key={value} value={value}>
                    {copy.ageOverlay[value]}
                  </option>
                ))}
              </SelectField>
              {managed && (
                <button
                  type="button"
                  aria-label={artworkCopy.reroll(copy.ageLines)}
                  onClick={() => {
                    const alternatives = ageOverlayStyles.filter(
                      (value) => value !== ageOverlay.value,
                    );
                    ageOverlay.change(
                      alternatives[Math.floor(Math.random() * alternatives.length)],
                    );
                  }}
                >
                  {copy.reroll}
                </button>
              )}
            </div>
          )}
          {slots
            .filter(
              (key) =>
                (!managed || key !== 'cap' || extended || Boolean(alternate?.cap)) &&
                (!clubJersey || key !== 'jersey'),
            )
            .map((key) => {
              const field = alternate?.[key];
              const options = field
                ? Object.keys(field.choices)
                : (optionsFor?.(key) ??
                  portraitOptions((extended ? nonPlayerCatalogs : portraitCatalogs)[pool], key));
              if (options.length === 1 && options[0] === 'none' && key === 'facialHair')
                return null;
              const alternatives = options.filter((option) => option !== recipe[key]);
              return (
                <div key={key} className={managed ? 'portrait-reroll-row' : undefined}>
                  <SelectField
                    label={field?.label ?? copy.fields[key]}
                    value={recipe[key]}
                    onChange={(event) => change({ ...recipe, [key]: event.target.value })}
                  >
                    {options.map((option) => (
                      <option key={option} value={option}>
                        {field?.choices[option] ??
                          optionLabels?.[key]?.[option] ??
                          (option === 'none'
                            ? copy.none
                            : (labels[pool][key]?.[option] ?? copy.variant(option)))}
                      </option>
                    ))}
                  </SelectField>
                  {managed && alternatives.length > 0 && (
                    <button
                      type="button"
                      aria-label={artworkCopy.reroll(field?.label ?? copy.fields[key])}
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
          {children}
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
