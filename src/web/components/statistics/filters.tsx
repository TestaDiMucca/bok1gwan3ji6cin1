import { RotateCcw } from 'lucide-react';
import { FilterBar, SelectField, SegmentedFilter, SwitchField } from '#components/ui/controls';
import { MultiSelectDropdown } from '#components/ui/menu-controls';
import { statsCopy as copy } from '#copy/en/statistics';
import { statsPositions, type StatsMetadata, type StatsQuery } from '#models/statistics';
import { sortLeagueEntries } from '#helpers/league-order';
import { ecosystemLabels, leagueEcosystems } from '#models/league/ecosystem';
import { governanceCopy } from '#copy/en/governance';

export function StatsFilters({
  query,
  metadata,
  update,
  reset,
  extra,
  setExtra,
}: {
  extra: boolean;
  setExtra: (checked: boolean) => void;
  query: StatsQuery;
  metadata?: StatsMetadata;
  update: (fields: Record<string, string>) => void;
  reset: () => void;
}) {
  return (
    <div className="stats-filters">
      <FilterBar>
        <SelectField
          hideLabel
          name="timeframe"
          label={copy.timeframe}
          value={query.timeframe}
          onChange={(e) =>
            update({
              timeframe: e.target.value,
              season: 'latest',
              team: '',
              pool: 'all',
              ...(e.target.value === 'career' ? { league: '' } : {}),
            })
          }
        >
          <option value="season">{copy.season}</option>
          <option value="career">{copy.career}</option>
        </SelectField>
        <ScopePickers query={query} metadata={metadata} update={update} />
        <SelectField
          hideLabel
          label={governanceCopy.ecosystem}
          value={query.ecosystem ?? ''}
          onChange={(e) =>
            update({ ecosystem: e.target.value, league: '', team: '', season: 'latest' })
          }
        >
          <option value="">{copy.all}</option>
          {leagueEcosystems.map((e) => (
            <option key={e} value={e}>
              {ecosystemLabels[e]}
            </option>
          ))}
        </SelectField>
        <button
          type="button"
          className="ui-control stats-reset"
          aria-label={copy.reset}
          title={copy.reset}
          onClick={reset}
        >
          <RotateCcw size={16} aria-hidden="true" />
        </button>
      </FilterBar>
      <FilterBar>
        {query.discipline === 'fielding' && (
          <SelectField
            hideLabel
            label={copy.positions}
            value={query.positions[0] ?? ''}
            onChange={(e) => update({ positions: e.target.value })}
          >
            <option value="">{copy.allPositions}</option>
            {statsPositions
              .filter((p) => !['OF', 'DH', 'PH', 'PR'].includes(p))
              .map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
          </SelectField>
        )}
        {query.view === 'players' && query.discipline !== 'fielding' && (
          <>
            <MultiSelectDropdown
              label={copy.positions}
              summary={query.positions.length ? query.positions.join(' / ') : copy.allPositions}
              name="positions"
              options={statsPositions}
              selected={query.positions}
              change={(positions) => update({ positions: positions.join(',') })}
            />
            {query.timeframe === 'season' && (
              <SegmentedFilter
                label={copy.pool}
                options={[
                  { value: 'all', label: copy.all },
                  { value: 'qualified', label: copy.qualified },
                ]}
                value={query.qualified ? 'qualified' : 'all'}
                change={(pool) => update({ pool, hideNoStats: '' })}
              />
            )}
            {!query.qualified && (
              <SwitchField
                checked={query.hideNoStats}
                label={copy.hideNoStats}
                onChange={(checked) => update({ hideNoStats: checked ? 'true' : '' })}
              />
            )}
          </>
        )}
        <SwitchField checked={extra} label={copy.extraStats} onChange={setExtra} />
      </FilterBar>
    </div>
  );
}

function ScopePickers({
  query,
  metadata,
  update,
}: {
  query: StatsQuery;
  metadata?: StatsMetadata;
  update: (fields: Record<string, string>) => void;
}) {
  const career = query.timeframe === 'career';
  const teams = (metadata?.teams ?? []).filter(
    (t) => t.leagueId === query.league && t.seasonNumber === query.season,
  );
  return (
    <>
      <SelectField
        hideLabel
        name="league"
        label={copy.league}
        value={query.league ?? ''}
        required={!career}
        disabled={!metadata?.leagues.length}
        title={metadata?.leagues.find((l) => l.id === query.league)?.name}
        onChange={(e) => update({ league: e.target.value, season: 'latest', team: '' })}
      >
        {career && <option value="">{copy.allLeagues}</option>}
        {!career && !metadata?.leagues.length && <option value="">{copy.noLeagues}</option>}
        {sortLeagueEntries(
          (metadata?.leagues ?? []).filter(
            (l) =>
              !query.ecosystem ||
              metadata?.seasons.some((s) => s.leagueId === l.id && s.ecosystem === query.ecosystem),
          ),
        ).map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </SelectField>
      <SeasonPicker query={query} metadata={metadata} update={update} />
      <SelectField
        hideLabel
        label={copy.phase}
        value={query.phase}
        onChange={(e) => update({ phase: e.target.value })}
      >
        <option value="regular">{copy.regular}</option>
        <option value="postseason">{copy.postseason}</option>
      </SelectField>
      <SelectField
        hideLabel
        name="team"
        label={copy.team}
        disabled={career}
        value={query.team ?? ''}
        onChange={(e) => update({ team: e.target.value })}
      >
        <option value="">{copy.allTeams}</option>
        {teams.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </SelectField>
    </>
  );
}

function SeasonPicker({
  query,
  metadata,
  update,
}: {
  query: StatsQuery;
  metadata?: StatsMetadata;
  update: (fields: Record<string, string>) => void;
}) {
  const seasons =
    metadata?.seasons.filter(
      (s) => s.leagueId === query.league && (!query.ecosystem || s.ecosystem === query.ecosystem),
    ) ?? [];
  const career = query.timeframe === 'career';
  return (
    <SelectField
      hideLabel
      name="season"
      label={copy.season}
      value={String(query.season)}
      disabled={career || !seasons.length}
      title={seasons.find((s) => s.number === query.season)?.name}
      onChange={(e) => update({ season: e.target.value, team: '' })}
    >
      {career ? (
        <option value="latest">{copy.allSeasons}</option>
      ) : (
        <>
          {!seasons.length && <option value="latest">{copy.latest}</option>}
          {seasons.map((s) => (
            <option key={s.id} value={s.number}>
              {s.name}
            </option>
          ))}
        </>
      )}
    </SelectField>
  );
}
