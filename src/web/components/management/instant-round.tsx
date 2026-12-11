import { useState } from 'react';
import { adminCopy as copy } from '#copy/en/admin';
import { useManagementWrite } from '#hooks/use-management';
import type { SimulatableRound } from '#models/admin';
import { ManagementToolRow, SaveStatus } from './forms.tsx';
import { Notify } from '#components/ui/notify';

export function InstantRoundForm({
  rounds,
  refresh,
}: {
  rounds: readonly SimulatableRound[];
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const [result, setResult] = useState<{ slate: number; finalized: number }>();
  const [selectedLeague, setSelectedLeague] = useState(rounds[0]?.leagueId ?? '');
  const round = rounds.find(({ leagueId }) => leagueId === selectedLeague);
  async function simulate() {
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
    <Notify message={copy.simulated(result.slate, result.finalized)} />
  ) : (
    <SaveStatus {...form} />
  );
  return (
    <ManagementToolRow
      label={copy.forceSimulation}
      description={rounds.length ? copy.roundHelp : copy.noRounds}
      options={
        rounds.length ? (
          <label>
            {copy.roundLabel}
            <select
              value={selectedLeague}
              disabled={form.pending}
              onChange={(event) => setSelectedLeague(event.target.value)}
            >
              {rounds.map(({ leagueId, leagueName, slate }) => (
                <option key={leagueId} value={leagueId}>
                  {copy.roundOption(leagueName, slate)}
                </option>
              ))}
            </select>
          </label>
        ) : undefined
      }
      onActivate={() => void simulate()}
      pending={form.pending}
      disabled={!round}
      status={status}
    />
  );
}
