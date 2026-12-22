import { useState } from 'react';
import { Link } from 'react-router';
import { generateParkLayout } from '#data/generation/park-layout';
import { ParkLayoutFields } from './layout-fields.tsx';
import { parkCopy } from '#copy/en/parks';
import '#styles/parks.css';
import { parkVenueTuning, parkTierForCapacity } from '#data/generation/park-venues';
import { parkQuirkCatalog, type ParkQuirk, type ParkQuirkKey } from '#models/park-quirks';
import type { ParkGroundRule, ParkWallDistances, WorldPark } from '#models/park';
import type { WorldCity } from '#models/management';
import { useManagementWrite } from '#hooks/use-management';
import { FormPanel, SaveStatus } from '#components/management/forms';
import { EditorSection } from '#components/management/editors/editor-section';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';
import { CityParkList } from './list.tsx';
import { ParkClubList } from './clubs.tsx';
import type { ManagedCityClub } from '#models/park-detail';
import { cityCopy as copy } from '#copy/en/cities';
import { ControlRow } from '#components/ui/controls';
import '#styles/cities.css';

type CityTeam = ManagedCityClub;
const presets = parkVenueTuning.generationPresets;

function matchingDistancePreset(walls: ParkWallDistances) {
  const match = Object.entries(presets).find(([, preset]) =>
    (['leftField', 'centerField', 'rightField'] as const).every(
      (field) => walls[field] === preset[field],
    ),
  );
  if (match) return match[0];
  return walls.leftField === walls.centerField && walls.rightField === walls.centerField
    ? 'uniform'
    : 'custom';
}

export function ParkManager({
  city,
  parks,
  teams,
  refresh,
}: {
  city: WorldCity;
  parks: readonly WorldPark[];
  teams: readonly CityTeam[];
  refresh: () => void;
}) {
  return (
    <section className="league-panel city-park-manager" aria-labelledby="manage-parks-title">
      <h2 id="manage-parks-title">{copy.parks}</h2>
      <CityParkList
        parks={parks}
        linkTo={(park) =>
          `/manage/world/cities/${encodeURIComponent(city.id)}/parks/${encodeURIComponent(park.id)}`
        }
      />
      <EditorSection title={copy.addPark} action={copy.addPark} inline>
        <ParkEditor city={city} teams={teams} refresh={refresh} />
      </EditorSection>
    </section>
  );
}

export function ParkEditor({
  city,
  park,
  teams,
  refresh,
}: {
  city: WorldCity;
  park?: WorldPark;
  teams: readonly CityTeam[];
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const editor = useEditorNavigation();
  const defaultWalls = park?.wallDistances ?? parkVenueTuning.generationPresets.standard;
  const [capacity, setCapacity] = useState(
    park?.capacity ?? parkVenueTuning.capacity.defaults[city.tier],
  );
  const [walls, setWalls] = useState(defaultWalls);
  const [heights, setHeights] = useState(park?.wallHeights);
  const [layout, setLayout] = useState(
    () =>
      park?.layout ??
      generateParkLayout(
        city.id + '/draft/' + crypto.randomUUID(),
        parkTierForCapacity(capacity),
        undefined,
        defaultWalls,
      ),
  );
  const [surface, setSurface] = useState(
    park?.surface ?? { type: 'grass' as const, condition: 95 },
  );
  const [groundRules, setGroundRules] = useState<ParkGroundRule[]>([...(park?.groundRules ?? [])]);
  const [quirks, setQuirks] = useState<ParkQuirk[]>([...(park?.quirks ?? [])]);
  const [teamId, setTeamId] = useState('');
  const endpoint = `/api/manage/world/cities/${encodeURIComponent(city.id)}/parks`;
  const tier = parkTierForCapacity(capacity);
  const wallPreset = layout.anchors ? 'custom' : matchingDistancePreset(walls);

  function changeCapacity(value: number) {
    setCapacity(value);
    const nextTier = parkTierForCapacity(value);
    setQuirks((current) =>
      current.filter((quirk) => {
        const definition = parkQuirkCatalog.find(({ key }) => key === quirk.key);
        return !definition?.eligibleTiers || definition.eligibleTiers.includes(nextTier);
      }),
    );
  }

  function choosePreset(value: string) {
    if (value === 'uniform') {
      setWalls({
        leftField: walls.centerField,
        centerField: walls.centerField,
        rightField: walls.centerField,
      });
    } else if (Object.hasOwn(presets, value)) {
      setWalls(presets[value as keyof typeof presets]);
    } else return;
    setLayout((current) => ({ ...current, anchors: undefined }));
  }

  function toggleQuirk(key: ParkQuirkKey, enabled: boolean) {
    const definition = parkQuirkCatalog.find((item) => item.key === key)!;
    setQuirks((current) =>
      enabled
        ? [
            ...current.filter((quirk) => quirk.key !== key),
            { key, strength: definition.strength[1] },
          ]
        : current.filter((quirk) => quirk.key !== key),
    );
  }

  async function save(values: FormData) {
    const result = await form.write(
      park ? `${endpoint}/${encodeURIComponent(park.id)}` : endpoint,
      park ? 'PUT' : 'POST',
      {
        name: values.get('name'),
        capacity,
        wallDistances: walls,
        wallHeights: heights,
        layout,
        surface,
        groundRules,
        quirks,
        revision: park?.revision ?? 0,
      },
    );
    if (result.ok) {
      editor?.saved();
      refresh();
    }
  }

  async function remove() {
    if (!park || !window.confirm(copy.confirmDeletePark)) return;
    const result = await form.write(`${endpoint}/${encodeURIComponent(park.id)}`, 'DELETE', {
      revision: park.revision,
    });
    if (result.ok) {
      editor?.finish();
      refresh();
    }
  }

  async function assign() {
    if (!park || !teamId) return;
    const team = teams.find((candidate) => candidate.id === teamId);
    if (!team) return;
    const result = await form.write(`${endpoint}/${encodeURIComponent(park.id)}/teams`, 'POST', {
      teamId: team.id,
      revision: team.revision,
    });
    if (result.ok) {
      setTeamId('');
      refresh();
    }
  }

  return (
    <>
      <FormPanel
        action={park ? undefined : copy.addPark}
        submit={(values) => void save(values)}
        pending={form.pending}
        status={<SaveStatus {...form} />}
        secondaryAction={
          <ParkDeleteButton
            park={park}
            pending={form.pending}
            assigned={Boolean(park?.teams?.length)}
            remove={() => void remove()}
          />
        }
      >
        <fieldset className="park-editor-section">
          <legend>{parkCopy.identity}</legend>
          <div className="park-editor-grid">
            <label>
              {copy.parkName}
              <input name="name" defaultValue={park?.name ?? `${city.name} Ballpark`} required />
            </label>
            <label>
              {copy.parkCapacity}
              <input
                name="capacity"
                type="number"
                min={parkVenueTuning.capacity.minimum}
                max={parkVenueTuning.capacity.cityMaximum[city.tier]}
                step="1000"
                value={capacity}
                onChange={(event) => changeCapacity(Number(event.currentTarget.value))}
                required
              />
            </label>
          </div>
          <p className="city-park-tier">
            {copy.parkTier}: {copy.parkTiers[tier]}
          </p>
        </fieldset>
        <fieldset className="park-editor-section">
          <legend>{parkCopy.dimensions}</legend>
          <label>
            {copy.wallPreset}
            <select
              value={wallPreset}
              onChange={(event) => choosePreset(event.currentTarget.value)}
            >
              {Object.entries(copy.wallPresets).map(([value, label]) => (
                <option value={value} key={value} disabled={value === 'custom'}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="city-park-walls">
            <legend>{copy.parkWalls}</legend>
            {(['leftField', 'centerField', 'rightField'] as const).map((field) => (
              <label key={field}>
                {copy[field]}
                <input
                  type="number"
                  min="250"
                  max="500"
                  value={walls[field]}
                  onChange={(event) =>
                    setWalls((current) => ({
                      ...current,
                      [field]: Number(event.currentTarget.value),
                    }))
                  }
                  required
                />
              </label>
            ))}
          </fieldset>
          {heights && (
            <fieldset className="city-park-walls">
              <legend>{copy.parkWallHeights}</legend>
              {(['leftField', 'centerField', 'rightField'] as const).map((field) => (
                <label key={field}>
                  {copy[field]}
                  <input
                    type="number"
                    min="1"
                    max="60"
                    step="0.1"
                    value={heights[field]}
                    onChange={(event) =>
                      setHeights(
                        (current) =>
                          current && {
                            ...current,
                            [field]: Number(event.currentTarget.value),
                          },
                      )
                    }
                    required
                  />
                </label>
              ))}
            </fieldset>
          )}
        </fieldset>
        <ParkLayoutFields
          layout={layout}
          change={setLayout}
          surface={surface}
          changeSurface={setSurface}
          walls={walls}
          changeWalls={setWalls}
          tier={tier}
          domed={quirks.some((q) => q.key === 'domed')}
        />
        <ParkMaintenance park={park} teams={teams} />
        <GroundRuleEditor rules={groundRules} change={setGroundRules} />
        <fieldset className="park-editor-section">
          <legend>{copy.parkQuirks}</legend>
          <div className="city-park-quirks">
            {parkQuirkCatalog
              .filter(({ key }) => key !== 'lumpyGrass')
              .map(({ key, eligibleTiers }) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={quirks.some((quirk) => quirk.key === key)}
                    disabled={Boolean(eligibleTiers && !eligibleTiers.includes(tier))}
                    onChange={(event) => toggleQuirk(key, event.currentTarget.checked)}
                  />
                  {copy[key]}
                </label>
              ))}
          </div>
        </fieldset>
        <ParkAssignments
          park={park}
          teams={teams}
          teamId={teamId}
          pending={form.pending}
          changeTeam={setTeamId}
          assign={() => void assign()}
        />
      </FormPanel>
      <ParkAffectedTeams park={park} teams={teams} />
    </>
  );
}

function ParkDeleteButton({
  park,
  pending,
  assigned,
  remove,
}: {
  park?: WorldPark;
  pending: boolean;
  assigned: boolean;
  remove: () => void;
}) {
  if (!park) return undefined;
  return (
    <button
      type="button"
      disabled={pending || assigned}
      title={assigned ? copy.reassignBeforeDelete : undefined}
      onClick={remove}
    >
      {copy.deletePark}
    </button>
  );
}

function ParkAffectedTeams({ park, teams }: { park?: WorldPark; teams: readonly CityTeam[] }) {
  if (!park) return null;
  const affected = teams.filter(({ parkId }) => parkId === park.id);
  return (
    <section className="city-park-affected-teams">
      <strong>{copy.teamsAffected}</strong>
      {affected.length ? <ParkClubList clubs={affected} /> : <span>{copy.noTeamsUsingPark}</span>}
    </section>
  );
}

function ParkAssignments({
  park,
  teams,
  teamId,
  pending,
  changeTeam,
  assign,
}: {
  park?: WorldPark;
  teams: readonly CityTeam[];
  teamId: string;
  pending: boolean;
  changeTeam: (id: string) => void;
  assign: () => void;
}) {
  if (!park) return null;
  return (
    <fieldset className="park-editor-section">
      <legend>{copy.assignTeam}</legend>
      <ControlRow>
        <label>
          {copy.assignTeam}
          <select value={teamId} onChange={(event) => changeTeam(event.currentTarget.value)}>
            <option value="">{copy.chooseTeam}</option>
            {teams.map((team) => (
              <option value={team.id} key={team.id}>
                {team.name}
                {team.parkId === park.id ? ` · ${copy.parkTiers[park.tier]}` : ''}
              </option>
            ))}
          </select>
        </label>
        <button type="button" disabled={pending || !teamId} onClick={assign}>
          {copy.applyAssignment}
        </button>
      </ControlRow>
    </fieldset>
  );
}

function nextGroundZone(rules: readonly ParkGroundRule[]) {
  let from = -45;
  for (const rule of [...rules].sort((a, b) => a.from - b.from)) {
    if (rule.from - from >= 1) return { from, to: Math.min(rule.from, from + 10) };
    from = Math.max(from, rule.to);
  }
  return 45 - from >= 1 ? { from, to: Math.min(45, from + 10) } : undefined;
}

function GroundRuleEditor({
  rules,
  change,
}: {
  rules: ParkGroundRule[];
  change: (rules: ParkGroundRule[]) => void;
}) {
  const next = nextGroundZone(rules);
  function update(index: number, patch: Partial<ParkGroundRule>) {
    change(rules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)));
  }
  return (
    <fieldset className="city-ground-rules park-editor-section">
      <legend>{copy.groundRules}</legend>
      <div className="city-ground-track" aria-hidden="true">
        {rules.map((rule, index) => (
          <span
            key={index}
            style={{
              left: `${Math.max(0, Math.min(100, (rule.from + 45) / 0.9))}%`,
              width: `${Math.max(0, Math.min(100, (rule.to - rule.from) / 0.9))}%`,
            }}
          />
        ))}
      </div>
      {rules.map((rule, index) => (
        <fieldset className="city-ground-zone" key={index}>
          <legend>
            {copy.groundZone} {index + 1}
          </legend>
          <label>
            {copy.groundZoneName}
            <input
              value={rule.name}
              required
              onChange={(e) => update(index, { name: e.currentTarget.value })}
            />
          </label>
          <label>
            {copy.groundFrom}
            <input
              type="number"
              min="-45"
              max="44"
              step="0.1"
              required
              value={rule.from}
              onChange={(e) => update(index, { from: Number(e.currentTarget.value) })}
            />
          </label>
          <label>
            {copy.groundTo}
            <input
              type="number"
              min="-44"
              max="45"
              step="0.1"
              required
              value={rule.to}
              onChange={(e) => update(index, { to: Number(e.currentTarget.value) })}
            />
          </label>
          <label>
            {copy.groundResult}
            <select
              value={rule.award}
              onChange={(e) => update(index, { award: Number(e.currentTarget.value) as 0 | 2 })}
            >
              <option value={0}>{copy.groundLive}</option>
              <option value={2}>{copy.groundAward}</option>
            </select>
          </label>
          <button type="button" onClick={() => change(rules.filter((_, i) => i !== index))}>
            {copy.removeGroundZone}
          </button>
        </fieldset>
      ))}
      <button
        type="button"
        disabled={!next || rules.length >= 8}
        onClick={() => {
          if (next)
            change([
              ...rules,
              { ...next, name: `${copy.groundZone} ${rules.length + 1}`, award: 2 },
            ]);
        }}
      >
        {copy.addGroundZone}
      </button>
    </fieldset>
  );
}

function ParkMaintenance({ park, teams }: { park?: WorldPark; teams: readonly CityTeam[] }) {
  if (!park?.maintenance) return null;
  return (
    <section className="park-editor-section park-maintenance">
      <h3>{parkCopy.maintenance}</h3>
      <p>
        {parkCopy.year}: {park.maintenance.year}
      </p>
      {park.maintenance.evidence && (
        <>
          <p>
            {parkCopy.games}: {park.maintenance.evidence.games} · {parkCopy.funding}:{' '}
            {park.maintenance.evidence.fundingRatio?.toFixed(2) ?? '—'}
          </p>
          <ul>
            {park.maintenance.evidence.clubs.map((club) => (
              <li key={club.teamId}>
                <Link to={`/teams/${encodeURIComponent(club.teamId)}`}>
                  {teams.find((t) => t.id === club.teamId)?.name ?? club.teamId}
                </Link>
                {` · ${club.games}/${park.maintenance!.evidence!.games}`}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
