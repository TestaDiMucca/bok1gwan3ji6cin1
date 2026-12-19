import { useEffect, useState } from 'react';
import { cityLightAt, cityLightPeriods, type CityLightPeriod } from '#data/city-economy/lighting';
import { cityEconomyCopy as copy } from '#copy/en/city-economy';
import { SelectField } from '#components/ui/controls';

export function useCityLighting(timeZone: string) {
  const [override, setOverride] = useState<CityLightPeriod | 'automatic'>('automatic');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const hour = Number(
    new Intl.DateTimeFormat('en', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(now),
  );
  const lighting = override === 'automatic' ? cityLightAt(hour) : override;
  const control = (
    <div className="city-lighting-control">
      <SelectField
        label={copy.lighting}
        value={override}
        onChange={(event) => setOverride(event.target.value as typeof override)}
      >
        <option value="automatic">{copy.automatic}</option>
        {cityLightPeriods.map((period) => (
          <option key={period} value={period}>
            {copy.periods[period]}
          </option>
        ))}
      </SelectField>
    </div>
  );
  return { lighting, control };
}
