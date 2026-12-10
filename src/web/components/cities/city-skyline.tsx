import { useId, useMemo } from 'react';
import { randomFor, pick } from '#helpers/generation/selection';
import { cityLandscapes, landscapeVariants } from '#data/generation/city-landscapes';
import type { CityTier, CityLandscape } from '#models/world-enrichment';
import { LandscapeLayer } from './landscape-layer.tsx';
export function automaticSkyline(cityId: string, tier: CityTier): CityLandscape {
  const base = pick(cityLandscapes[tier], randomFor(87121, `${cityId}/landscape`));
  const random = randomFor(87121, `${cityId}/landscape-variants`);
  return {
    back: pick(landscapeVariants[base.back], random),
    mid: pick(landscapeVariants[base.mid], random),
    front: pick(landscapeVariants[base.front], random),
  };
}
export function CitySkyline({
  cityId,
  tier,
  skyline,
}: {
  cityId: string;
  tier: CityTier;
  skyline?: CityLandscape | null;
}) {
  const gradient = useId();
  const layout = useMemo(() => skyline ?? automaticSkyline(cityId, tier), [cityId, tier, skyline]);
  return (
    <svg
      className="city-skyline"
      viewBox="0 0 1440 400"
      preserveAspectRatio="xMidYMax slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#53b5e2" />
          <stop offset=".7" stopColor="#d9f1f5" />
          <stop offset="1" stopColor="#f2f9f7" />
        </linearGradient>
      </defs>
      <rect width="1440" height="400" fill={`url(#${gradient})`} />
      <g fill="#fff" opacity=".7">
        {[70, 270, 510, 750, 1050, 1290].map((x, index) => (
          <g key={x} transform={`translate(${x} ${105 + (index % 3) * 25})`}>
            <ellipse rx="55" ry="8" />
            <ellipse cx="-12" cy="-5" rx="27" ry="12" />
            <ellipse cx="20" cy="-3" rx="22" ry="9" />
          </g>
        ))}
      </g>
      {(['back', 'mid', 'front'] as const).map((slot, index) => (
        <g
          key={slot}
          data-layer={slot}
          data-landscape={layout[slot]}
          fill={`var(--city-landscape-${slot})`}
          color={`var(--city-landscape-${slot})`}
          transform={`translate(0 ${index * 22})`}
        >
          <LandscapeLayer kind={layout[slot]} seed={`${cityId}/skyline/${index}`} />
        </g>
      ))}
    </svg>
  );
}
