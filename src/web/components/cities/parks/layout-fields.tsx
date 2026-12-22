import {
  boundaryTypes,
  parkFamilies,
  parkMaterials,
  type ParkLayout,
  type ParkSurfaceState,
} from '#models/park-layout';
import type { ParkTier, ParkWallDistances } from '#models/park';
import {
  defaultParkAlleys,
  generateParkLayout,
  regenerateParkBoundary,
} from '#data/generation/park-layout';
import { parkVenueTuning } from '#data/generation/park-venues';
import { ParkDiagram } from './diagram.tsx';
import { parkCopy as copy } from '#copy/en/parks';
import { AccordionGroup, AccordionSection } from '#components/ui/accordion';
import { ControlRow } from '#components/ui/controls';

export function ParkLayoutFields({
  layout,
  change,
  surface,
  changeSurface,
  walls,
  changeWalls,
  tier,
  domed,
}: {
  layout: ParkLayout;
  change: (value: ParkLayout) => void;
  surface: ParkSurfaceState;
  changeSurface: (value: ParkSurfaceState) => void;
  walls: ParkWallDistances;
  changeWalls: (value: ParkWallDistances) => void;
  tier: ParkTier;
  domed: boolean;
}) {
  function regenerateLayout(distances: ParkWallDistances) {
    const variant = (layout.variant ?? 0) + 1;
    change(generateParkLayout(layout.seed, tier, layout.family, distances, variant));
  }
  function applyFamily() {
    const presets = parkVenueTuning.generationPresets;
    const nextWalls =
      layout.family === 'wooden' || layout.family === 'jewelBox'
        ? presets.compact
        : layout.family === 'multipurpose'
          ? presets.spacious
          : presets.standard;
    changeWalls(nextWalls);
    regenerateLayout(nextWalls);
  }
  function updateSection(index: number, patch: Partial<ParkLayout['sections'][number]>) {
    const sections = layout.sections.map((s, i) => ({
      ...s,
      ...(i === index ? patch : {}),
    }));
    change({ ...layout, legacyWalls: undefined, sections });
  }
  function split(index: number) {
    const sections = [...layout.sections];
    const s = sections[index],
      middle = (s.from + s.to) / 2;
    sections.splice(index, 1, { ...s, to: middle }, { ...s, from: middle });
    change({ ...layout, legacyWalls: undefined, sections });
  }
  function join(index: number) {
    const sections = [...layout.sections];
    sections.splice(index, 2, { ...sections[index], to: sections[index + 1].to });
    change({ ...layout, sections });
  }
  return (
    <>
      <fieldset className="park-editor-section">
        <legend>{copy.layoutSettings}</legend>
        <div className="park-editor-grid">
          <label>
            {copy.family}
            <select
              value={layout.family}
              onChange={(e) =>
                change({ ...layout, family: e.target.value as ParkLayout['family'] })
              }
            >
              {parkFamilies.map((family) => (
                <option key={family} value={family}>
                  {copy.families[family]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {copy.backdrop}
            <select
              title={copy.backdropHelp}
              value={layout.backdrop}
              onChange={(e) =>
                change({ ...layout, backdrop: e.target.value as ParkLayout['backdrop'] })
              }
            >
              {Object.entries(copy.backdrops).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            {copy.surface}
            <select
              value={surface.type}
              onChange={(e) =>
                changeSurface({ ...surface, type: e.target.value as ParkSurfaceState['type'] })
              }
            >
              {Object.entries(copy.surfaces).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            {copy.condition}
            <input
              type="number"
              min="0"
              max="100"
              value={surface.condition}
              onChange={(e) => changeSurface({ ...surface, condition: Number(e.target.value) })}
            />
          </label>
        </div>
        <ControlRow>
          <button type="button" onClick={applyFamily}>
            {copy.applyFamily}
          </button>
          <button type="button" onClick={() => change(regenerateParkBoundary(layout, tier))}>
            {copy.regenerateBoundary}
          </button>
          <button type="button" onClick={() => regenerateLayout(walls)}>
            {copy.regenerateLayout}
          </button>
        </ControlRow>
      </fieldset>
      <fieldset className="park-editor-section">
        <legend>{copy.foul}</legend>
        <div className="park-editor-grid">
          {(['left', 'right', 'backstop'] as const).map((key) => (
            <label key={key}>
              {copy[key]}
              <input
                type="number"
                min={key === 'backstop' ? 15 : 10}
                max="150"
                value={layout.foul[key]}
                onChange={(e) =>
                  change({ ...layout, foul: { ...layout.foul, [key]: Number(e.target.value) } })
                }
              />
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="park-editor-section">
        <legend>{copy.outfieldContour}</legend>
        <label>
          <input
            type="checkbox"
            checked={Boolean(layout.anchors)}
            onChange={(e) =>
              change({
                ...layout,
                legacyWalls: undefined,
                anchors: e.target.checked ? defaultParkAlleys(walls) : undefined,
              })
            }
          />
          {copy.angledWall}
        </label>
        {layout.anchors && (
          <div className="park-editor-grid">
            {(['leftCenter', 'rightCenter'] as const).map((key) => (
              <label key={key}>
                {copy[key]}
                <input
                  type="number"
                  min="250"
                  max="500"
                  value={layout.anchors![key]}
                  onChange={(e) =>
                    change({
                      ...layout,
                      anchors: { ...layout.anchors!, [key]: Number(e.target.value) },
                    })
                  }
                />
              </label>
            ))}
          </div>
        )}
      </fieldset>
      <fieldset className="park-editor-section">
        <legend>{copy.sections}</legend>
        <AccordionGroup>
          {layout.sections.map((section, index) => (
            <AccordionSection
              key={index}
              value={`boundary-${index}`}
              title={`${section.from}° – ${section.to}°`}
            >
              <div className="park-editor-grid">
                {index < layout.sections.length - 1 && (
                  <label>
                    {copy.sectionEnd}
                    <input
                      type="number"
                      min={section.from + 0.1}
                      max={layout.sections[index + 1].to - 0.1}
                      step="0.1"
                      value={section.to}
                      onChange={(e) => {
                        const end = Number(e.target.value);
                        change({
                          ...layout,
                          sections: layout.sections.map((s, i) =>
                            i === index
                              ? { ...s, to: end }
                              : i === index + 1
                                ? { ...s, from: end }
                                : s,
                          ),
                        });
                      }}
                    />
                  </label>
                )}
                <label>
                  {copy.boundary}
                  <select
                    value={section.type}
                    onChange={(e) =>
                      updateSection(index, { type: e.target.value as typeof section.type })
                    }
                  >
                    {boundaryTypes.map((type) => (
                      <option key={type} value={type}>
                        {copy.types[type]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {copy.material}
                  <select
                    value={section.material}
                    onChange={(e) =>
                      updateSection(index, {
                        material: e.target.value as typeof section.material,
                        ivyAward: undefined,
                      })
                    }
                  >
                    {parkMaterials.map((material) => (
                      <option key={material} value={material}>
                        {copy.materials[material]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {copy.height}
                  <input
                    type="number"
                    min="0"
                    max="80"
                    value={section.height ?? ''}
                    placeholder={copy.inheritedHeight}
                    onChange={(e) =>
                      updateSection(index, {
                        height: e.target.value === '' ? undefined : Number(e.target.value),
                      })
                    }
                  />
                </label>
                {section.material === 'ivy' && (
                  <label className="park-editor-check">
                    <input
                      type="checkbox"
                      checked={section.ivyAward === 2}
                      onChange={(e) =>
                        updateSection(index, { ivyAward: e.target.checked ? 2 : undefined })
                      }
                    />
                    {copy.ivy}
                  </label>
                )}
              </div>
              <ControlRow>
                {layout.sections.length < 16 && (
                  <button type="button" onClick={() => split(index)}>
                    {copy.addSection}
                  </button>
                )}
                {index < layout.sections.length - 1 && (
                  <button type="button" onClick={() => join(index)}>
                    {copy.removeSection}
                  </button>
                )}
              </ControlRow>
            </AccordionSection>
          ))}
        </AccordionGroup>
      </fieldset>
      <section className="park-editor-section">
        <h3>{copy.preview}</h3>
        <ParkDiagram
          park={{
            wallDistances: walls,
            layout,
            quirks: domed ? [{ key: 'domed', strength: 1 }] : [],
          }}
        />
      </section>
    </>
  );
}
