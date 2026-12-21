import { useId } from 'react';
import { artworkUrl } from '#components/portraits/appearance';
import { SampleMark } from '#components/portraits/sample-mark';
import { parkWallRadius } from '#helpers/parks/geometry';
import { groundRuleAt } from '#helpers/parks/ground-rules';
import type { ExhibitionTeam } from '#models/exhibition';
import type { FieldPoint } from '#models/game-result';
import type { FrozenParkContext } from '#models/park';
import { homePlate, projectField } from '../field-projection.ts';

/** The wall and contact endpoint share one projection; only the outfield changes. */
export function parkBoundary(context: FrozenParkContext, inset = 0): FieldPoint[] {
  return Array.from({ length: 65 }, (_, index) => {
    const angle = -Math.PI / 4 + (index / 64) * (Math.PI / 2);
    const direction = { x: Math.sin(angle), y: Math.cos(angle) };
    const radius = parkWallRadius(context, direction);
    const point = projectField({ x: direction.x * radius, y: direction.y * radius });
    if (inset === 0) return point;
    // Apply decorative widths after projection so distant tracks do not collapse.
    const depth = Math.hypot(point.x - homePlate.x, point.y - homePlate.y);
    const scale = (depth - inset * 260) / depth;
    return {
      x: homePlate.x + (point.x - homePlate.x) * scale,
      y: homePlate.y + (point.y - homePlate.y) * scale,
    };
  });
}

export function parkLogoPlacement(context?: FrozenParkContext) {
  const grassTop = context ? parkBoundary(context, 0.035)[32].y : 190;
  const y = Math.max(206, grassTop + 8);
  return y + 64 <= 278
    ? { x: 293, y, width: 96, height: 64, infield: false }
    : { x: 314, y: 352, width: 48, height: 32, infield: true };
}

function path(points: readonly FieldPoint[]) {
  return points.map(({ x, y }, index) => `${index ? 'L' : 'M'}${x} ${y}`).join(' ');
}

function fan(points: readonly FieldPoint[]) {
  return `${path([homePlate, ...points])}Z`;
}

export function ParkSurface({
  context,
  home,
}: {
  context?: FrozenParkContext;
  home: ExhibitionTeam;
}) {
  const id = useId();
  const logo = parkLogoPlacement(context);
  const wall = context ? parkBoundary(context) : undefined;
  const grass = context ? parkBoundary(context, 0.035) : undefined;
  const outer = context ? parkBoundary(context, -0.025) : undefined;
  const grassPath = grass ? fan(grass) : 'M320 449 107 251Q343 83 580 251Z';
  return (
    <>
      <defs>
        <clipPath id={`${id}-grass`}>
          <path d={grassPath} />
        </clipPath>
      </defs>
      <path
        className="field-wall"
        d={
          wall && outer
            ? `${path(wall)} ${path([...outer].reverse()).replace('M', 'L')}Z`
            : 'M96 245Q343 64 592 245V229Q343 48 96 229Z'
        }
      />
      {context && wall && Boolean(context.groundRules?.length) && (
        <g className="field-ground-rules" aria-label="Ground rules">
          {wall.slice(0, -1).map((point, index) => {
            const angle = -Math.PI / 4 + ((index + 0.5) / 64) * (Math.PI / 2);
            const rule = groundRuleAt(context.groundRules, {
              x: Math.sin(angle),
              y: Math.cos(angle),
            });
            return rule ? (
              <path key={index} d={path([point, wall[index + 1]])}>
                <title>{rule.name}</title>
              </path>
            ) : null;
          })}
        </g>
      )}
      <path
        className="field-warning-track"
        d={wall ? fan(wall) : 'M320 454 96 245Q343 64 592 245Z'}
      />
      <path className="field-grass" d={grassPath} />
      <g clipPath={`url(#${id}-grass)`}>
        <path className="field-stripe" d="M320 434 165 216Q194 199 228 187Z" />
        <path className="field-stripe" d="M320 434 438 182Q480 196 515 213Z" />
        {!logo.infield && <HomeFieldLogo home={home} placement={logo} />}
      </g>
      <path className="field-dirt" d="M320 460 217 374Q253 315 337 283Q416 313 442 374Z" />
      <path className="field-grass" d="M321 419 267 371 335 322 390 370Z" />
      {logo.infield && <HomeFieldLogo home={home} placement={logo} />}
      <path
        className="foul-lines"
        d={
          wall
            ? path([wall[0], homePlate, wall.at(-1)!])
            : `M96 245 ${homePlate.x} ${homePlate.y} 592 245`
        }
      />
    </>
  );
}

function HomeFieldLogo({
  home,
  placement,
}: {
  home: ExhibitionTeam;
  placement: ReturnType<typeof parkLogoPlacement>;
}) {
  const { x, y, width, height } = placement;
  const id = useId();
  // Keep internal artwork contrast while tinting every part with the same grass-marking color.
  return (
    <g className="field-home-logo" data-home-team={home.id} aria-hidden="true">
      <defs>
        <filter id={`${id}-contrast`}>
          <feColorMatrix
            type="matrix"
            values="0.6378 2.1456 0.2166 0 0.1 0.6378 2.1456 0.2166 0 0.1 0.6378 2.1456 0.2166 0 0.1 0 0 0 1 0"
          />
        </filter>
        <mask
          id={id}
          maskUnits="userSpaceOnUse"
          x={x}
          y={y}
          width={width}
          height={height}
          style={{ maskType: 'luminance' }}
        >
          {home.logoId ? (
            <image
              href={artworkUrl(home.logoId, home)}
              x={x}
              y={y}
              width={width}
              height={height}
              preserveAspectRatio="xMidYMid meet"
              filter={`url(#${id}-contrast)`}
            />
          ) : (
            <svg x={x} y={y} width={width} height={height} viewBox="0 0 112 128">
              <SampleMark kind="club" color="white" letterName={home.name} />
            </svg>
          )}
        </mask>
      </defs>
      <rect x={x} y={y} width={width} height={height} mask={`url(#${id})`} />
    </g>
  );
}
