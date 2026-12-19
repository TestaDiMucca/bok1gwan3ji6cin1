import type { CityLightPeriod } from '#data/city-economy/lighting';
import type { CityTier } from '#models/world-enrichment';
import { pick, randomFor } from '#helpers/generation/selection';

const streetStyles = {
  hometownOnly: { upper: [4, 12, 25, 34], widths: [108, 126, 145], gap: 52, depth: 0 },
  moonLevel: { upper: [12, 36, 54, 72], widths: [120, 140, 158], gap: 18, depth: 4 },
  lowerLevel: { upper: [38, 76, 108, 138], widths: [108, 126, 144], gap: 9, depth: 8 },
  topLevel: { upper: [82, 156, 196, 220], widths: [110, 130, 144], gap: 2, depth: 16 },
} as const;

const tierRoof = {
  hometownOnly: [
    'M4 36 V21 L90 -13 L176 21 V36Z',
    'M4 36 V15 L46 -6 H134 L176 15 V36Z',
    'M4 36 V20 Q90 -11 176 20 V36Z',
    'M4 36 V15 H99 V6 H176 V36Z',
  ],
  moonLevel: [
    'M4 36 V16 L90 -8 L176 16 V36Z',
    'M4 36 V13 H24 V3 H156 V13 H176 V36Z',
    'M4 36 V14 Q90 -9 176 14 V36Z',
    'M4 36 V16 H41 V6 H72 V-4 H109 V6 H140 V16 H176 V36Z',
  ],
  lowerLevel: [
    'M4 36 V12 H34 V3 H146 V12 H176 V36Z',
    'M4 36 V8 H176 V36Z',
    'M4 36 V15 Q90 -12 176 15 V36Z',
    'M4 36 V4 H35 V-4 H145 V4 H176 V36Z',
  ],
  topLevel: [
    'M4 36 V12 H28 V3 H152 V12 H176 V36Z',
    'M4 36 V3 H176 V36Z',
    'M4 36 V15 H45 V4 H76 V-6 H104 V4 H135 V15 H176 V36Z',
    'M4 36 V18 H34 V2 H176 V36Z',
  ],
} as const;

export const streetStyle = (tier: CityTier) => streetStyles[tier];

// Set back some metropolitan towers above the ground floor or the first two floors.
const metroInset = [0, 22, 32, 10];
const metroPodiumFloors = [0, 0, 2, 1];

export function StoreMass({
  variant,
  tier,
  upper,
  paint,
  glass,
}: {
  variant: number;
  tier: CityTier;
  upper: number;
  paint: string;
  glass: string;
}) {
  // Store signs and entrances use the same lower artboard for every upper floor.
  const floors = Math.floor((upper + 1) / 36);
  const urban = tier === 'topLevel';
  const bays = urban ? 5 + (variant % 2) : 3 + (variant % 2);
  const inset = urban ? metroInset[variant] : 0;
  const podium = urban ? Math.min(metroPodiumFloors[variant], floors - 1) : 0;
  const podiumTop = 30 - 36 * podium;
  const towerScale = (180 - 2 * inset) / 180;
  return (
    <g stroke="#35383e" strokeWidth="2">
      <g transform={`translate(${inset} 0) scale(${towerScale} 1)`}>
        <path d={tierRoof[tier][variant]} transform={`translate(0 ${-upper})`} fill={paint} />
        <rect x="6" y={30 - upper} width="168" height={upper - 36 * podium} fill={paint} />
      </g>
      <rect x="6" y={podiumTop} width="168" height={200 - podiumTop} fill={paint} />
      <path d="M6 35 H174 M6 94 H174 M6 190 H174" fill="none" strokeOpacity=".55" />
      {Array.from({ length: floors }, (_, floor) => (
        <g
          key={floor}
          transform={floor < podium ? undefined : `translate(${inset} 0) scale(${towerScale} 1)`}
        >
          <UpperFloor
            y={5 - 36 * floor}
            bays={bays}
            glass={glass}
            variant={variant}
            ribbon={urban && variant === 3}
          />
        </g>
      ))}
      {tier === 'hometownOnly' && floors === 0 && variant < 3 && (
        <path
          d="M15 17 L90 -5 L165 17"
          transform={`translate(0 ${12 - upper})`}
          strokeOpacity=".45"
          fill="none"
        />
      )}
    </g>
  );
}

function UpperFloor({
  y,
  bays,
  glass,
  variant,
  ribbon,
}: {
  y: number;
  bays: number;
  glass: string;
  variant: number;
  ribbon: boolean;
}) {
  const spacing = 148 / bays;
  if (ribbon)
    return (
      <g transform={`translate(0 ${y})`} fill={glass}>
        <rect className="street-glass" x="15" width="150" height="23" />
        <path d="M40 0 V23 M65 0 V23 M90 0 V23 M115 0 V23 M140 0 V23" opacity=".45" />
      </g>
    );
  return (
    <g transform={`translate(0 ${y})`} fill={glass}>
      {Array.from({ length: bays }, (_, bay) => {
        const x = 18 + bay * spacing;
        const shuttered = variant === 2;
        const shutterWidth = shuttered ? 4 : 0;
        return (
          <g key={bay}>
            <rect
              className="street-glass"
              x={x + shutterWidth}
              width={spacing - 8 - 2 * shutterWidth}
              height="23"
              opacity={(bay + variant) % 4 === 0 ? 0.55 : 0.94}
            />
            {shuttered && (
              <path d={`M${x} 0 V23 M${x + spacing - 8} 0 V23`} stroke="#68564d" strokeWidth="4" />
            )}
          </g>
        );
      })}
      <path d="M6 29 H174" fill="none" strokeOpacity=".32" />
    </g>
  );
}

export function StreetDepth({
  id,
  tier,
  width,
  ground,
  lighting,
}: {
  id: string;
  tier: CityTier;
  width: number;
  ground: number;
  lighting: CityLightPeriod;
}) {
  const lit = lighting === 'night' || lighting === 'evening';
  const count = streetStyle(tier).depth;
  const random = randomFor(65194, id);
  const midPaint = lit ? ['#324451', '#414359', '#403e50'] : ['#72868b', '#879198', '#7b7c8a'];
  return (
    <g data-backdrop-glow={lighting === 'night' ? true : undefined}>
      {Array.from({ length: count }, (_, index) => {
        const span = width / count;
        const x = (index + (random() - 0.5) * 0.44) * span;
        const tall = tier === 'topLevel';
        const height = (tall ? 155 : 118) + random() * (tall ? 166 : 90);
        return (
          <BackdropBuilding
            key={index}
            x={x}
            y={ground - height - 20}
            width={span * 0.88}
            height={height}
            paint={pick(midPaint, random)}
            lit={lit}
            stepped={random() < 0.45}
          />
        );
      })}
    </g>
  );
}

function BackdropBuilding({
  x,
  y,
  width,
  height,
  paint,
  lit,
  stepped,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
  paint: string;
  lit: boolean;
  stepped: boolean;
}) {
  return (
    <g transform={`translate(${x} ${y})`} fill={paint}>
      <rect width={width} height={height} />
      {stepped && <rect x={width * 0.2} y="-13" width={width * 0.6} height="14" />}
      <g
        stroke={lit ? '#d5a873' : '#c2d3d7'}
        opacity={lit ? 0.53 : 0.58}
        strokeWidth="3"
        strokeDasharray="5 6"
      >
        {[0.24, 0.5, 0.76].map((anchor) => (
          <path className="street-glass" key={anchor} d={`M${width * anchor} 12 V${height - 8}`} />
        ))}
      </g>
    </g>
  );
}

export function StreetGap({
  x,
  width,
  ground,
  tier,
  id,
  lit,
}: {
  x: number;
  width: number;
  ground: number;
  tier: CityTier;
  id: string;
  lit: boolean;
}) {
  if (tier === 'topLevel' || tier === 'lowerLevel') return null;
  const random = randomFor(5371, id);
  const kind = pick(['tree', 'shrub', 'fence'] as const, random);
  const foliage = lit ? '#404e4c' : pick(['#6c8055', '#7f8d59', '#587965'], random);
  const wood = lit ? '#655650' : '#877258';
  const height = 34 + random() * 23;
  return (
    <g transform={`translate(${x + width / 2} ${ground})`}>
      {kind === 'tree' && (
        <>
          <path d={`M-2 0 V${-height} H2 V0Z`} fill={wood} />
          <ellipse cy={-height} rx={width * 0.34} ry="18" fill={foliage} />
          <ellipse cx={width * 0.18} cy={-height + 10} rx={width * 0.26} ry="11" fill={foliage} />
        </>
      )}
      {kind === 'shrub' && (
        <>
          <ellipse cy="-6" rx={width * 0.41} ry="10" fill={foliage} />
          <ellipse cx={-width * 0.22} cy="-9" rx={width * 0.22} ry="8" fill={foliage} />
        </>
      )}
      {kind === 'fence' && (
        <path
          d={`M${-width / 2} -9 H${width / 2} M${-width / 2} -17 H${width / 2} M-6 -22 V0 M6 -22 V0`}
          stroke={wood}
          strokeWidth="3"
          fill="none"
        />
      )}
    </g>
  );
}
