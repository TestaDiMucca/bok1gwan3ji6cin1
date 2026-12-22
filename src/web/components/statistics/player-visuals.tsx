import { useCallback, useState } from 'react';
import { readPlayerVisualStats } from '#api/players';
import { usePollingRead } from '#hooks/use-polling-read';
import { SelectField } from '#components/ui/controls';
import { ReadError } from '#components/league/read-error';
import { visualCopy as copy } from '#copy/en/visual-stats';
import type { VisualScope } from '#models/visual-stats';
import { PitchProfile } from './player-pitch-profile.js';
import { HitSpray } from './player-hit-spray.js';
import '#styles/stat-charts.css';

export function PlayerVisuals({
  playerId,
  throws,
}: {
  playerId: string;
  throws?: 'left' | 'right';
}) {
  const read = useCallback(
    (signal: AbortSignal) => readPlayerVisualStats(playerId, signal),
    [playerId],
  );
  const { result, retry } = usePollingRead(read, null, true);
  if (result.status === 'loading') return null;
  if (result.status === 'error') return <ReadError message={copy.error} retry={retry} />;
  const scopes = result.value?.scopes ?? [];
  if (!scopes.length) return null;
  return <VisualSections key={playerId} scopes={scopes} throws={throws} />;
}

function VisualSections({
  scopes,
  throws,
}: {
  scopes: readonly VisualScope[];
  throws?: 'left' | 'right';
}) {
  const [scopeKey, setScope] = useState('');
  const key = (s: VisualScope) => JSON.stringify([s.seasonId, s.phase]);
  const selected =
    scopes.find((s) => key(s) === scopeKey) ??
    scopes.find((s) => s.phase === 'regular' && Object.keys(s.line.pitches).length > 0) ??
    scopes.find((s) => s.phase === 'regular') ??
    scopes[0];
  const picker = scopes.length > 1 && (
    <SelectField
      label={copy.scope}
      value={key(selected)}
      onChange={(e) => setScope(e.target.value)}
    >
      {scopes.map((s) => (
        <option key={key(s)} value={key(s)}>
          {s.league} · {s.season} · {copy[s.phase]}
        </option>
      ))}
    </SelectField>
  );
  const hasPitches = scopes.some((s) => Object.keys(s.line.pitches).length > 0);
  const hasHits = scopes.some((s) => Object.keys(s.line.hits).length > 0);
  return (
    <div className="league-sections visual-stat-section player-visuals">
      {hasPitches && (
        <section className="league-panel visual-stat-section" aria-label={copy.profile}>
          <h2>{copy.profile}</h2>
          {picker}
          <PitchProfile key={key(selected)} line={selected.line} throws={throws} />
        </section>
      )}
      {hasHits && (
        <section className="league-panel visual-stat-section" aria-label={copy.spray}>
          <h2>{copy.spray}</h2>
          {picker}
          <HitSpray key={key(selected)} line={selected.line} totalHits={selected.totalHits} />
        </section>
      )}
    </div>
  );
}
