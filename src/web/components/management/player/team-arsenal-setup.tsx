import { useState } from 'react';
import type { ManagedPlayer, ManagedTeam } from '#models/management';
import type { PitchRepertoire } from '#models/player-profile';
import { managementCopy as copy } from '#copy/en/management';
import { useManagementWrite } from '#hooks/use-management';
import { SaveStatus } from '#components/management/forms';

type Preview = {
  seed: number;
  entries: { id: string; revision: number; name: string; repertoire: PitchRepertoire }[];
};

export function TeamArsenalSetup({
  team,
  players,
  refresh,
}: {
  team: ManagedTeam;
  players: ManagedPlayer[];
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const [selected, setSelected] = useState<string[]>([]);
  const [replace, setReplace] = useState(false);
  const [preview, setPreview] = useState<Preview & { replace: boolean }>();
  const pitchers = players.filter(
    (player) =>
      !player.retired &&
      (player.role === 'pitcher' ||
        (player.profile.twoWay as { role?: string } | undefined)?.role === 'pitcher'),
  );
  const path = `/api/manage/teams/${encodeURIComponent(team.id)}/players/arsenals`;
  function toggle(id: string) {
    setSelected((old) => (old.includes(id) ? old.filter((item) => item !== id) : [...old, id]));
    setPreview(undefined);
  }
  async function showPreview() {
    const result = await form.write<Preview>(path, 'POST', {
      preview: true,
      replace,
      players: pitchers
        .filter(({ id }) => selected.includes(id))
        .map(({ id, revision }) => ({ id, revision })),
    });
    if (result.ok) setPreview({ ...result.result, replace });
  }
  async function commit() {
    if (!preview || !window.confirm(copy.confirmArsenals)) return;
    const result = await form.write<Preview>(path, 'POST', {
      seed: preview.seed,
      replace: preview.replace,
      players: preview.entries.map(({ id, revision }) => ({ id, revision })),
    });
    if (result.ok) {
      setPreview(undefined);
      setSelected([]);
      refresh();
    }
  }
  return (
    <section className="management-panel">
      <h2>{copy.pitchArsenals}</h2>
      <fieldset disabled={form.pending}>
        <legend>{copy.selectPitchers}</legend>
        {pitchers.map(({ id, profile }) => (
          <label key={id}>
            <input type="checkbox" checked={selected.includes(id)} onChange={() => toggle(id)} />
            {String(profile.name)}
          </label>
        ))}
      </fieldset>
      <label>
        <input
          type="checkbox"
          disabled={form.pending}
          checked={replace}
          onChange={(event) => {
            setReplace(event.target.checked);
            setPreview(undefined);
          }}
        />
        {copy.replaceArsenals}
      </label>
      <button
        type="button"
        disabled={!selected.length || form.pending}
        onClick={() => void showPreview()}
      >
        {copy.previewArsenals}
      </button>
      {preview && (
        <>
          <ul>
            {preview.entries.map(({ id, name, repertoire }) => (
              <li key={id}>
                {name} ·{' '}
                {repertoire
                  .map(
                    ({ kind, velocity, usage, quality }) =>
                      `${copy.pitchKinds[kind]} ${velocity} mph · ${copy.pitchUsage} ${usage?.toFixed(2) ?? '—'} · ${copy.pitchQuality} ${quality ?? '—'}`,
                  )
                  .join(' / ')}
              </li>
            ))}
          </ul>
          <button type="button" disabled={form.pending} onClick={() => void commit()}>
            {copy.applyArsenals}
          </button>
        </>
      )}
      <SaveStatus {...form} />
    </section>
  );
}
