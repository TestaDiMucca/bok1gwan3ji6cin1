import { randomFor } from '#helpers/generation/selection';
import type { LandscapeKind } from '#models/world-enrichment';

export function AdditionalLandscape({
  kind,
  variant,
  seed,
}: {
  kind: LandscapeKind;
  variant: number;
  seed: string;
}) {
  if (kind === 'forest') {
    const random = randomFor(87121, seed);
    return (
      <>
        {Array.from({ length: 55 }, (_, index) => {
          const x = index * 28 - 30;
          const top = 250 + random() * 65;
          return variant === 3 ? (
            <path
              key={index}
              d={`M${x} 405V${top + 45} M${x - 18} ${top + 55} L${x} ${top} L${x + 18} ${top + 55}Z`}
              stroke="currentColor"
              strokeWidth="5"
            />
          ) : (
            <g key={index}>
              <rect x={x - 3} y={top + 35} width="6" height="100" />
              <circle cx={x} cy={top + 30} r={22 + random() * 9} />
              <circle cx={x - 13} cy={top + 42} r="16" />
              <circle cx={x + 14} cy={top + 40} r="17" />
            </g>
          );
        })}
      </>
    );
  }
  if (kind === 'plains')
    return variant === 3 ? (
      <path d="M0 340 Q180 305 350 332 Q570 255 780 326 Q1040 290 1200 320 Q1320 300 1440 325 V440 H0Z" />
    ) : (
      <path d="M0 325 Q220 350 440 300 Q650 245 870 305 Q1140 360 1440 285 V440 H0Z" />
    );
  if (kind === 'fields')
    return (
      <>
        <path
          d={
            variant === 3
              ? 'M0 325 Q400 280 760 335 T1440 305 V440 H0Z'
              : 'M0 350 Q280 295 610 325 T1440 340 V440 H0Z'
          }
        />
        <path
          d={
            variant === 3
              ? 'M0 365 Q400 310 760 365 T1440 335 M0 390 Q400 335 760 390 T1440 360 M300 320 L180 440 M620 325 L650 440 M1000 330 L1200 440'
              : 'M0 385 L1440 360 M0 410 L1440 390 M450 320 L80 440 M700 330 L600 440 M950 330 L1150 440'
          }
          fill="none"
          stroke="var(--city-landscape-furrow)"
          strokeWidth="4"
        />
      </>
    );
  return (
    <>
      <path
        d={
          variant === 3
            ? 'M0 310 Q300 275 590 330 T1100 315 T1440 300 V440 H0Z'
            : 'M0 345 Q300 280 650 320 T1440 330 V440 H0Z'
        }
      />
      <path
        d={
          variant === 3
            ? 'M0 350 Q300 315 590 365 T1100 350 T1440 335 V440 H0Z'
            : 'M0 370 Q300 315 650 350 T1440 360 V440 H0Z'
        }
        fill="var(--city-landscape-water)"
      />
      <path
        d={
          variant === 3
            ? 'M80 380h120 m200 20h100 m330-25h160 m180 23h140'
            : 'M40 400h150 m250-15h100 m280 17h130 m220-10h120'
        }
        fill="none"
        stroke="var(--city-landscape-wave)"
        strokeWidth="3"
      />
    </>
  );
}
