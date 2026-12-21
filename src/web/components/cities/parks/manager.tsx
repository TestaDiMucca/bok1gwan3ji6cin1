import { useState } from 'react';
import { parkVenueTuning, parkTierForCapacity } from '#data/generation/park-venues';
import { parkQuirkCatalog, type ParkQuirk, type ParkQuirkKey } from '#models/park-quirks';
import type { ParkGroundRule, WorldPark } from '#models/park';
import type { WorldCity } from '#models/management';
import { useManagementWrite } from '#hooks/use-management';
import { FormPanel, SaveStatus } from '#components/management/forms';
import { EditorSection } from '#components/management/editors/editor-section';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';
import { IdentityMark } from '#components/portraits/appearance';
import { cityCopy as copy } from '#copy/en/cities';
import '#styles/cities.css';

type CityTeam = {
  id: string;
  name: string;
  parkId: string | null;
  revision: number;
  logoId: string | null;
  primaryColor: string;
  secondaryColor: string;
};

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
      {parks.length === 0 && <p>{copy.noParks}</p>}
      {parks.map((park) => (
        <EditorSection key={park.id} title={park.name} summary={<ParkSummary park={park} />}>
          <ParkEditor city={city} park={park} teams={teams} refresh={refresh} />
        </EditorSection>
      ))}
      <EditorSection title={copy.addPark} action={copy.addPark} inline>
        <ParkEditor city={city} teams={teams} refresh={refresh} />
      </EditorSection>
    </section>
  );
}

function ParkSummary({ park }: { park: WorldPark }) {
  return (
    <dl>
      <div>
        <dt>{copy.parkCapacity}</dt>
        <dd>{copy.parkCapacityDetail(park.capacity)}</dd>
      </div>
      <div>
        <dt>{copy.parkTier}</dt>
        <dd>{copy.parkTiers[park.tier]}</dd>
      </div>
      <div>
        <dt>{copy.parkWalls}</dt>
        <dd>
          {copy.parkWallsDetail(
            park.wallDistances.leftField,
            park.wallDistances.centerField,
            park.wallDistances.rightField,
          )}
        </dd>
      </div>
    </dl>
  );
}

function ParkEditor({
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
  const [groundRules, setGroundRules] = useState<ParkGroundRule[]>([...(park?.groundRules ?? [])]);
  const [quirks, setQuirks] = useState<ParkQuirk[]>([...(park?.quirks ?? [])]);
  const [teamId, setTeamId] = useState('');
  const endpoint = `/api/manage/world/cities/${encodeURIComponent(city.id)}/parks`;
  const tier = parkTierForCapacity(capacity);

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
      return;
    }
    if (value in parkVenueTuning.generationPresets)
      setWalls(
        parkVenueTuning.generationPresets[value as keyof typeof parkVenueTuning.generationPresets],
      );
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
        <p className="city-park-tier">
          {copy.parkTier}: {copy.parkTiers[tier]}
        </p>
        <label>
          {copy.wallPreset}
          <select
            defaultValue="custom"
            onChange={(event) => choosePreset(event.currentTarget.value)}
          >
            {Object.entries(copy.wallPresets).map(([value, label]) => (
              <option value={value} key={value}>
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
        <GroundRuleEditor rules={groundRules} change={setGroundRules} />
        <fieldset className="city-park-quirks">
          <legend>{copy.parkQuirks}</legend>
          {parkQuirkCatalog.map(({ key, eligibleTiers }) => (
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
    <div className="city-park-affected-teams">
      <strong>{copy.teamsAffected}</strong>
      {affected.length ? (
        <ul aria-label={copy.teamsAffected}>
          {affected.map((team) => (
            <li key={team.id}>
              <span role="img" aria-label={team.name} title={team.name}>
                <IdentityMark kind="club" identity={team} />
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <span>{copy.noTeamsUsingPark}</span>
      )}
    </div>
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
    <>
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
    </>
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
    <fieldset className="city-ground-rules">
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
