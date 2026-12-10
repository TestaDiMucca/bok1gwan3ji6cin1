import type { LandscapeKind } from '#data/generation/city-landscapes';
import { randomFor } from '#helpers/generation/selection';
import { AdditionalLandscape } from './landscape-variants.tsx';

function buildingShape(kind: LandscapeKind, stepped: boolean) {
  const small = kind === 'village' || kind === 'cottages';
  const ranges: Record<string, readonly number[]> = {
    towers: [120, 160],
    buildings: [75, 90],
    village: [28, 36],
    cottages: [28, 36],
  };
  return {
    small,
    heightRange: (ranges[kind] ?? ranges.cottages)[Number(stepped)],
    widthRange: small ? (stepped ? 26 : 18) : stepped ? 44 : 34,
  };
}
function Buildings({
  kind,
  seed,
  stepped,
  variant,
}: {
  kind: LandscapeKind;
  seed: string;
  stepped: boolean;
  variant: number;
}) {
  const random = randomFor(87121, seed);
  const { small, heightRange, widthRange } = buildingShape(kind, stepped);
  const buildings = [];
  const start = small ? 530 + random() * 160 : -20;
  const end = small ? start + (kind === 'cottages' ? 210 : 440) : 1460;
  for (let x = start; x < end;) {
    const width = 16 + Math.floor(random() * widthRange);
    const height =
      20 + Math.floor(random() * heightRange * (variant === 3 ? 0.8 : variant === 4 ? 1.15 : 1));
    const spire = kind === 'towers' && random() < 0.13;
    buildings.push(<Building key={x} {...{ x, width, height, stepped, small, variant, spire }} />);
    x += width + (small ? 12 + random() * 25 : 2);
  }
  return <>{buildings}</>;
}
function Building({
  x,
  width,
  height,
  stepped,
  small,
  variant,
  spire,
}: {
  x: number;
  width: number;
  height: number;
  stepped: boolean;
  small: boolean;
  variant: number;
  spire: boolean;
}) {
  const roof = variant === 3 ? 20 : variant === 4 ? 7 : 12;
  return (
    <g>
      <rect x={x} y={360 - height} width={width} height={height + 40} />
      {stepped && !small && (
        <rect x={x + width * 0.2} y={350 - height} width={width * 0.6} height={15} />
      )}
      {small && (
        <path d={`M${x - 3} ${360 - height}l${width / 2 + 3} -${roof}l${width / 2 + 3} ${roof}Z`} />
      )}
      {!small && variant === 3 && (
        <path d={`M${x} ${360 - height}l${width / 2} -${width / 3}l${width / 2} ${width / 3}Z`} />
      )}
      {!small && variant === 4 && (
        <rect x={x + width * 0.4} y={340 - height} width={width * 0.2} height={20} />
      )}
      {spire && (
        <path
          d={`M${x + width * 0.2} ${360 - height}L${x + width / 2} ${330 - height}L${x + width * 0.8} ${360 - height}Z M${x + width / 2} ${330 - height}v-18`}
          stroke="currentColor"
          strokeWidth="2"
        />
      )}
    </g>
  );
}
function Mountains({ seed, variant }: { seed: string; variant: number }) {
  const random = randomFor(87121, seed);
  const points: [number, number][] = [[-80, 300]];
  let x = -80;
  while (x < 1500) {
    const width = (variant === 3 ? 220 : variant === 4 ? 80 : 110) + random() * 220;
    const peak = (variant === 3 ? 165 : variant === 4 ? 75 : 110) + random() * 155;
    points.push([x + width * (0.15 + random() * 0.25), peak + 25 + random() * 40]);
    points.push([x + width * (0.4 + random() * 0.3), peak]);
    x += width;
    points.push([x, 260 + random() * 85]);
  }
  const ridge =
    variant === 2 || variant === 3
      ? points
          .slice(1)
          .map(([px, py], i) => {
            const [nx, ny] = points[i + 2] ?? [px + 80, py];
            return `Q${px},${py} ${(px + nx) / 2},${(py + ny) / 2}`;
          })
          .join(' ')
      : points
          .slice(1)
          .map(([px, py]) => `L${px},${py}`)
          .join(' ');
  return <path d={`M-80,420 L${points[0].join(',')} ${ridge} L1600,440H-80Z`} />;
}
function Forest({ seed }: { seed: string }) {
  const random = randomFor(87121, seed);
  return (
    <>
      {Array.from({ length: 65 }, (_, i) => {
        const x = i * 24 - 20;
        const top = 265 + random() * 40;
        return (
          <path
            key={i}
            d={`M${x},385v-45m-18,15l18,-${355 - top}l18,${355 - top}Z m-14,-15l14,-${335 - top}l14,${335 - top}Z`}
            stroke="currentColor"
            strokeWidth="4"
          />
        );
      })}
    </>
  );
}
export function LandscapeLayer({ kind, seed }: { kind: LandscapeKind; seed: string }) {
  const variant = Number(kind.match(/[234]$/)?.[0] ?? 1);
  const base = kind.replace(/[234]$/, '') as LandscapeKind;
  seed = `${seed}/${variant}`;
  if (variant >= 3 && ['forest', 'plains', 'fields', 'shoreline'].includes(base))
    return <AdditionalLandscape kind={base} variant={variant} seed={seed} />;
  return <StandardLandscape kind={base} variant={variant} seed={seed} />;
}
function StandardLandscape({
  kind: base,
  seed,
  variant,
}: {
  kind: LandscapeKind;
  seed: string;
  variant: number;
}) {
  if (variant === 2 && base === 'forest')
    return (
      <g>
        {Array.from({ length: 45 }, (_, i) => (
          <g key={i}>
            <rect x={i * 34} y={310} width={5} height={90} />
            <ellipse cx={i * 34 + 2} cy={300 + (i % 4) * 8} rx={23} ry={35} />
          </g>
        ))}
      </g>
    );
  if (variant === 2 && base === 'plains')
    return <path d="M0 330Q180 260 430 320T900 270T1440 310V440H0Z" />;
  if (variant === 2 && base === 'fields')
    return (
      <>
        <path d="M0 340Q350 275 720 335T1440 315V440H0Z" />
        <path
          d="M0 385L1440 345M0 410L1440 370M300 330l220 110M900 330l180 110"
          fill="none"
          stroke="var(--city-landscape-furrow)"
          strokeWidth={4}
        />
      </>
    );
  if (variant === 2 && base === 'shoreline')
    return (
      <>
        <path d="M0 325Q500 280 800 345T1440 315V440H0Z" />
        <path d="M0 350Q500 305 800 370T1440 340V440H0Z" fill="var(--city-landscape-water)" />
      </>
    );
  const kind = base;
  if (kind === 'mountains') return <Mountains seed={seed} variant={variant} />;
  if (kind === 'forest') return <Forest seed={seed} />;
  if (kind === 'plains') return <path d="M0 310Q260 220 520 310T1040 290T1500 310V440H0Z" />;
  if (kind === 'fields')
    return (
      <>
        <path d="M0 330Q380 300 730 325T1440 310V440H0Z" />
        <path
          d="M0 355Q380 325 730 350T1440 335M400 330l-180 110M800 335l120 105M1100 335l240 105"
          fill="none"
          stroke="var(--city-landscape-furrow)"
          strokeWidth="3"
        />
      </>
    );
  if (kind === 'shoreline')
    return (
      <>
        <path d="M0 320Q380 290 760 325T1440 310V440H0Z" />
        <path d="M0 337Q380 307 760 342T1440 327V440H0Z" fill="var(--city-landscape-water)" />
        <path
          d="M120 365h90m230-12h130m300 18h110m220-12h130"
          stroke="var(--city-landscape-wave)"
          strokeWidth="3"
        />
      </>
    );
  return (
    <Buildings kind={kind} seed={seed} stepped={variant === 2 || variant === 4} variant={variant} />
  );
}
