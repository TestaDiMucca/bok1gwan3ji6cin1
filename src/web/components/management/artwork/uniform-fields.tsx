import { useState } from 'react';
import { PortraitAppearance, type ArtworkIdentity } from '#components/portraits/appearance';
import { SelectField } from '#components/ui/controls';
import { portraitCopy as copy } from '#copy/en/portraits';
import { capStyles, jerseyStyles, type ClubUniform } from '#models/artwork';

export function UniformFields({
  uniform,
  colors,
}: {
  uniform: Required<ClubUniform>;
  colors: Pick<ArtworkIdentity, 'primaryColor' | 'secondaryColor'>;
}) {
  const [capStyle, setCap] = useState(uniform.capStyle);
  const [jerseyStyle, setJersey] = useState(uniform.jerseyStyle);
  return (
    <fieldset className="management-fields">
      <legend>{copy.uniform}</legend>
      <SelectField
        label={copy.capStyle}
        name="capStyle"
        value={capStyle}
        onChange={(event) => setCap(event.target.value as typeof capStyle)}
      >
        {capStyles.map((style) => (
          <option key={style} value={style}>
            {copy.options.cap[style]}
          </option>
        ))}
      </SelectField>
      <SelectField
        label={copy.jerseyStyle}
        name="jerseyStyle"
        value={jerseyStyle}
        onChange={(event) => setJersey(event.target.value as typeof jerseyStyle)}
      >
        {jerseyStyles.map((style) => (
          <option key={style} value={style}>
            {copy.options.jersey[style]}
          </option>
        ))}
      </SelectField>
      <div className="club-uniform-preview">
        <PortraitAppearance
          player={{}}
          identity={{ ...colors, capStyle, jerseyStyle }}
          label={copy.uniformPreview}
        />
      </div>
    </fieldset>
  );
}
