export const cityLightPeriods = ['sunrise', 'daylight', 'evening', 'night'] as const;
export type CityLightPeriod = (typeof cityLightPeriods)[number];

// Use the host calendar hour for each lighting change.
export function cityLightAt(hour: number): CityLightPeriod {
  if (hour >= 5 && hour < 8) return 'sunrise';
  if (hour >= 8 && hour < 17) return 'daylight';
  if (hour >= 17 && hour < 20) return 'evening';
  return 'night';
}

export const cityLightPalettes = {
  sunrise: {
    sky: ['#dc8d83', '#f8cba2', '#fce7bd'],
    land: ['#d9a99f', '#b37878', '#805d6a'],
    clouds: '#fbe4ce',
  },
  daylight: {
    sky: ['#53b5e2', '#d9f1f5', '#f2f9f7'],
    land: ['#90c5db', '#459ec5', '#1377a6'],
    clouds: '#ffffff',
  },
  evening: {
    sky: ['#605887', '#d28c89', '#f3bb87'],
    land: ['#9c829b', '#775d78', '#4b4768'],
    clouds: '#f4c7b1',
  },
  night: {
    sky: ['#10182f', '#263754', '#45516a'],
    land: ['#354563', '#283753', '#182943'],
    clouds: '#8191af',
  },
} as const;
