import { PageLayout, PageHeader } from '#components/layout/page';
import { useEffect, useState, type CSSProperties } from 'react';
import { Breadcrumb } from '#components/navigation/breadcrumb';
import { SelectField } from '#components/ui/controls';
import { LayerControls } from '#components/portraits/layer-controls';
import { SampleMark } from '#components/portraits/sample-mark';
import { PlayerPortrait, type PortraitProportions } from '#components/portraits/player-portrait';
import { exhibitionCopy } from '#copy/en/exhibition';
import { leagueCopy } from '#copy/en/league';
import { portraitCopy as copy } from '#copy/en/portraits';
import {
  generatePortrait,
  neutralPortrait,
  neutralUniform,
  portraitOptionCounts,
  type PortraitColors,
  type PortraitRecipe,
  type PortraitPool,
} from '#data/portraits/catalog';
import { portraitCatalogs } from '../assets/portraits/catalog.ts';
import '#styles/league.css';

const neutralSize = { width: 100, height: 100 };
const sizeControls = [
  { axis: 'width', min: 85, max: 115 },
  { axis: 'height', min: 90, max: 106 },
] as const;
export function PortraitPreviewPage() {
  const [pool, setPool] = useState<PortraitPool>('m');
  const catalog = portraitCatalogs[pool];
  const optionCounts = portraitOptionCounts(catalog);
  const [recipe, setRecipe] = useState(neutralPortrait);
  const [colors, setColors] = useState(neutralUniform);
  const [size, setSize] = useState(neutralSize);
  useEffect(() => {
    document.title = leagueCopy.pageTitle(copy.title);
  }, []);

  function reset() {
    setRecipe(neutralPortrait);
    setColors(neutralUniform);
    setSize(neutralSize);
  }

  return (
    <PageLayout className="league-page portrait-preview-page">
      <PageHeader>
        <Breadcrumb
          links={[{ href: '/exhibition', label: exhibitionCopy.title }]}
          current={copy.title}
        />
        <h1>{copy.title}</h1>
        <p>{copy.intro}</p>
      </PageHeader>
      <div className="portrait-preview-grid">
        <PortraitExamples
          pool={pool}
          recipe={recipe}
          colors={colors}
          proportions={{ width: size.width / 100, height: size.height / 100 }}
        />
        <section className="league-panel portrait-controls" aria-label={copy.layers}>
          <SelectField
            label={copy.pool}
            value={pool}
            onChange={(event) => {
              setPool(event.target.value as PortraitPool);
              setRecipe(neutralPortrait);
            }}
          >
            <option value="m">{copy.pools.m}</option>
            <option value="f">{copy.pools.f}</option>
          </SelectField>
          <LayerControls recipe={recipe} pool={pool} change={setRecipe} />
          <fieldset className="portrait-fieldset">
            <legend>{copy.proportions}</legend>
            <div className="portrait-layer-fields">
              {sizeControls.map(({ axis, min, max }) => (
                <label key={axis} className="portrait-scale-control">
                  <span>{copy[axis]}</span>
                  <span aria-hidden="true">{copy.scale(size[axis])}</span>
                  <input
                    type="range"
                    min={min}
                    max={max}
                    value={size[axis]}
                    aria-valuetext={copy.scale(size[axis])}
                    onChange={(event) =>
                      setSize({ ...size, [axis]: event.currentTarget.valueAsNumber })
                    }
                  />
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="portrait-fieldset">
            <legend>{copy.colors}</legend>
            <div className="portrait-club-fields">
              <label>
                {copy.primary}
                <input
                  className="ui-control"
                  type="color"
                  value={colors.primary}
                  onChange={(event) => setColors({ ...colors, primary: event.target.value })}
                />
              </label>
              <label>
                {copy.secondary}
                <input
                  className="ui-control"
                  type="color"
                  value={colors.secondary}
                  onChange={(event) => setColors({ ...colors, secondary: event.target.value })}
                />
              </label>
            </div>
          </fieldset>
          <div className="portrait-club-fields">
            <button
              className="ui-control portrait-reset"
              type="button"
              onClick={() =>
                setRecipe((current) => generatePortrait(catalog, Math.random, current))
              }
            >
              {copy.randomize}
            </button>
            <button className="ui-control portrait-reset" type="button" onClick={reset}>
              {copy.reset}
            </button>
          </div>
        </section>
      </div>
      <p className="portrait-option-summary">
        {copy.optionSummary(
          optionCounts.totalAvailableOptions,
          optionCounts.nonClothingCombinations.toLocaleString(),
        )}
      </p>
    </PageLayout>
  );
}

function PortraitExamples({
  pool,
  recipe,
  colors,
  proportions,
}: {
  pool: PortraitPool;
  recipe: PortraitRecipe;
  colors: PortraitColors;
  proportions: PortraitProportions;
}) {
  const portrait = { pool, recipe, colors, proportions };
  return (
    <section
      className="league-panel portrait-examples"
      aria-label={copy.preview}
      style={
        { '--portrait-club': colors.primary, '--portrait-trim': colors.secondary } as CSSProperties
      }
    >
      <figure className="portrait-profile-example">
        <div className="portrait-stage">
          <PlayerPortrait {...portrait} label={copy.preview} />
        </div>
        <figcaption>{copy.profile}</figcaption>
      </figure>
      <div className="portrait-small-examples">
        <figure className="portrait-scale-example">
          <div className="portrait-roster-example">
            <PlayerPortrait {...portrait} />
            <span>{copy.samplePlayer}</span>
          </div>
          <figcaption>{copy.roster}</figcaption>
        </figure>
        <figure className="portrait-scale-example">
          <div className="portrait-matchup-example">
            <PlayerPortrait {...portrait} />
            <span>
              {exhibitionCopy.atBat}
              <strong>{copy.samplePlayer}</strong>
            </span>
          </div>
          <figcaption>{copy.matchup}</figcaption>
        </figure>
      </div>
      <div className="portrait-marks">
        <span>
          <SampleMark kind="league" color="var(--muted-foreground)" />
          {copy.sampleLeague}
        </span>
        <span>
          <SampleMark kind="club" color={colors.primary} />
          {copy.sampleClub}
        </span>
      </div>
    </section>
  );
}
