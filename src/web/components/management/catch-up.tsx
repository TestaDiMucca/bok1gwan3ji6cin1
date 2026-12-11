import { useState } from 'react';
import { adminCopy as copy } from '#copy/en/admin';
import { useManagementWrite } from '#hooks/use-management';
import type { SimulatableRound } from '#models/admin';
import { ManagementToolRow, SaveStatus } from './forms.tsx';
import { Notify } from '#components/ui/notify';

export function CatchUpForm({
  leagues,
  refresh,
}: {
  leagues: readonly SimulatableRound[];
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const [result, setResult] = useState<number>();
  const [selectedLeague, setSelectedLeague] = useState(leagues[0]?.leagueId ?? '');
  const league = leagues.find(({ leagueId }) => leagueId === selectedLeague);
  async function submit() {
    if (!league) return;
    setResult(undefined);
    const response = await form.write<{ finalized: number }>(
      '/api/manage/admin/catch-up',
      'POST',
      league,
    );
    if (response.ok) setResult(response.result.finalized);
    refresh();
  }
  const status =
    result !== undefined ? <Notify message={copy.caughtUp(result)} /> : <SaveStatus {...form} />;
  return (
    <ManagementToolRow
      label={copy.catchUp}
      description={leagues.length ? copy.catchUpHelp : copy.noCatchUp}
      options={
        leagues.length ? (
          <label>
            {copy.playbackLeague}
            <select
              value={selectedLeague}
              disabled={form.pending}
              onChange={(event) => setSelectedLeague(event.target.value)}
            >
              {leagues.map((league) => (
                <option key={league.leagueId} value={league.leagueId}>
                  {league.leagueName}
                </option>
              ))}
            </select>
          </label>
        ) : undefined
      }
      onActivate={() => void submit()}
      pending={form.pending}
      disabled={!league}
      status={status}
    />
  );
}
