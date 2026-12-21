import { SelectField } from '#components/ui/controls';
import { portraitCopy as copy } from '#copy/en/portraits';
import { fitPortrait, type PortraitRecipe, type PortraitPool } from '#data/portraits/catalog';
import { nonPlayerCatalogs } from '../../assets/portraits/catalog.ts';
import { LayerControls } from './layer-controls.tsx';
import type { ComponentProps } from 'react';

export function NonPlayerControls(props: ComponentProps<typeof LayerControls>) {
  const pool = props.recipe.pool ?? 'm';
  function changePool(next: PortraitPool) {
    props.change({ ...fitPortrait(nonPlayerCatalogs[next], props.recipe), pool: next });
  }
  return (
    <>
      <SelectField
        label={copy.pool}
        value={pool}
        onChange={(event) => changePool(event.target.value as PortraitPool)}
      >
        {(['m', 'f'] as const).map((value) => (
          <option key={value} value={value}>
            {copy.pools[value]}
          </option>
        ))}
      </SelectField>
      <LayerControls
        {...props}
        pool={pool}
        extended
        optionLabels={{ hair: copy.nonPlayerHair }}
        change={(recipe: PortraitRecipe) => props.change({ ...recipe, pool })}
      />
    </>
  );
}
