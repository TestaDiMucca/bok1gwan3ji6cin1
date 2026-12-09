import { useSearchParams } from 'react-router';
import { SelectField } from '#components/ui/controls';
import { managementCopy } from '#copy/en/management';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeagueSeasons } from '#hooks/use-league';

export function SeasonSelection() {
  const { result } = useLeagueSeasons();
  const [query, change] = useSearchParams();
  const seasons = result.status === 'ready' ? result.value : null;
  if (!seasons?.length) return null;
  const latest = seasons.reduce((current, season) =>
    season.number > current.number ? season : current,
  );
  function changeSeason(value: string) {
    const search = new URLSearchParams(query);
    search.delete('page');
    search.delete('slate');
    if (value) search.set('season', value);
    else search.delete('season');
    change(search);
  }
  return (
    <SelectField
      label={managementCopy.season}
      value={query.get('season') ?? ''}
      onChange={(event) => changeSeason(event.target.value)}
    >
      <option value="">
        {managementCopy.latestSeason} · {copy.namedSeason(latest.number, latest.name)}
      </option>
      {seasons.map(({ number, name }) => (
        <option key={number} value={number}>
          {copy.namedSeason(number, name)}
        </option>
      ))}
    </SelectField>
  );
}
