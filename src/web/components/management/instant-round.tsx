import { useState } from 'react';
import { adminCopy as copy } from '#copy/en/admin';
import { useManagementWrite } from '#hooks/use-management';
import type { SimulatableRound } from '#models/admin';
import { FormPanel, SaveStatus } from './forms.tsx';

export function InstantRoundForm({
  rounds,
  refresh,
}: {
  rounds: readonly SimulatableRound[];
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const [result, setResult] = useState<{ slate: number; finalized: number }>();
  async function simulate(fields: FormData) {
    const round = rounds.find(({ leagueId }) => leagueId === fields.get('league'));
    if (!round) return;
    setResult(undefined);
    const response = await form.write<{ slate: number; finalized: number }>(
      '/api/manage/admin/round',
      'POST',
      round,
    );
    if (response.ok) setResult(response.result);
    refresh();
  }
  const status = result ? (
    <p role="status">{copy.simulated(result.slate, result.finalized)}</p>
  ) : (
    <SaveStatus {...form} />
  );
  if (!rounds.length)
    return (
      <section className="league-panel management-panel">
        <h2>{copy.simulateRound}</h2>
        <p className="management-subtext">{copy.noRounds}</p>
        {status}
      </section>
    );
  return (
    <FormPanel
      title={copy.simulateRound}
      note={copy.roundHelp}
      action={copy.simulateRound}
      pending={form.pending}
      status={status}
      submit={(fields) => void simulate(fields)}
    >
      <label>
        {copy.roundLabel}
        <select name="league" required>
          {rounds.map(({ leagueId, leagueName, slate }) => (
            <option key={leagueId} value={leagueId}>
              {copy.roundOption(leagueName, slate)}
            </option>
          ))}
        </select>
      </label>
    </FormPanel>
  );
}
