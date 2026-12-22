import { useId } from 'react';
import { artworkUrl } from '#components/portraits/appearance';
import { SampleMark } from '#components/portraits/sample-mark';
import { randomFor } from '#helpers/generation/selection';
import {
  foulOutline,
  sectionBoundaryPoints,
  parkBackdropPoints,
  parkTreePoints,
  parkCoordinates,
} from '#helpers/parks/layout';
import type { ParkSection } from '#models/park-layout';
import { parkWallRadius } from '#helpers/parks/geometry';
import { groundRuleAt } from '#helpers/parks/ground-rules';
import type { ExhibitionTeam } from '#models/exhibition';
import type { FieldPoint } from '#models/game-result';
import type { FrozenParkContext } from '#models/park';
import { ParkRoof } from './roof.tsx';
import '#styles/park-materials.css';
import { homePlate, projectField } from '../field-projection.ts';

/** The wall and contact endpoint share one projection; only the outfield changes. */
export function parkBoundary(context: FrozenParkContext, inset = 0): FieldPoint[] {
  if (context.layout)
    return context.layout.sections.flatMap((section) =>
      sectionBoundary(context, section, hasPhysicalEdge(section) ? inset : 0),
    );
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

function sectionBoundary(
  context: FrozenParkContext,
  section: ParkSection,
  inset = 0,
  outer = true,
) {
  // The inset is a fraction of the standard field depth.
  return sectionBoundaryPoints(context, section, -inset * 400, outer).map((point) =>
    projectField(parkCoordinates(point, context)),
  );
}

function ParkBackdrop({ context }: { context: FrozenParkContext }) {
  const layout = context.layout!;
  const random = randomFor(26, layout.seed + '/backdrop/' + (layout.variant ?? 0));
  return (
    <g aria-hidden="true" data-park-family={layout.family}>
      {layout.sections.map((section, index) => {
        const points = parkBackdropPoints(context, section).map((point) =>
          projectField(parkCoordinates(point, context)),
        );
        return (
          <g key={index}>
            {layout.backdrop === 'seating' && (
              <path className="field-seating park-stands" d={path(points)} />
            )}
            {(layout.backdrop === 'trees' || section.type === 'treeline') && (
              <g className="field-trees">
                {parkTreePoints(points).map((point, i) => (
                  <ellipse
                    key={i}
                    cx={point.x}
                    cy={point.y - 4 - random() * 5}
                    rx={5 + random() * 4}
                    ry={6 + random() * 5}
                  />
                ))}
              </g>
            )}
          </g>
        );
      })}
    </g>
  );
}

function hasPhysicalEdge(section: ParkSection) {
  return section.type === 'wall' || section.type === 'fence';
}

function ParkEdges({ context }: { context: FrozenParkContext }) {
  return (
    <g aria-hidden="true">
      {context.layout!.sections.map((section, index) => {
        if (!hasPhysicalEdge(section)) return null;
        const edge = sectionBoundary(context, section);
        const track = sectionBoundary(context, section, 0.035);
        return (
          <g key={index}>
            <path className="field-warning-track" d={path([...edge, ...track.reverse()]) + 'Z'} />
            <path
              className={section.type === 'fence' ? 'field-fence' : 'field-physical-wall'}
              data-park-material={section.material}
              d={path(edge)}
            />
          </g>
        );
      })}
    </g>
  );
}

export function parkLogoPlacement(context?: FrozenParkContext) {
  const grassTop = context
    ? parkBoundary(context, 0.035).reduce((a, p) => Math.min(a, p.y), 434)
    : 190;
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
  const modern = Boolean(context?.layout);
  const foul =
    context && modern
      ? foulOutline(context).map((p) => projectField(parkCoordinates(p, context)))
      : [];
  const grassPath = grass ? fan(grass) : 'M320 449 107 251Q343 83 580 251Z';
  return (
    <>
      <defs>
        <clipPath id={`${id}-grass`}>
          <path d={grassPath} />
        </clipPath>
      </defs>
      {!modern && <LegacyWall wall={wall} outer={outer} />}
      {context && wall && <GroundRuleMarks context={context} wall={wall} />}
      {!modern && (
        <path
          className="field-warning-track"
          d={wall ? fan(wall) : 'M320 454 96 245Q343 64 592 245Z'}
        />
      )}
      <path className="field-grass" d={modern && wall ? fan(wall) : grassPath} />
      {foul.length > 0 && <path className="field-grass" d={path([homePlate, ...foul]) + 'Z'} />}
      <g clipPath={`url(#${id}-grass)`}>
        <path className="field-stripe" d="M320 434 165 216Q194 199 228 187Z" />
        <path className="field-stripe" d="M320 434 438 182Q480 196 515 213Z" />
        {!logo.infield && <HomeFieldLogo home={home} placement={logo} />}
      </g>
      {modern && context && <ModernEdges context={context} boundary={wall!} />}

      <path className="field-dirt" d="M320 460 217 374Q253 315 337 283Q416 313 442 374Z" />
      <path className="field-grass" d="M321 419 267 371 335 322 390 370Z" />
      {logo.infield && <HomeFieldLogo home={home} placement={logo} />}
      <path className="foul-lines" d={foulLines(foul, wall)} />
    </>
  );
}

function foulLines(foul: readonly FieldPoint[], wall?: FieldPoint[]) {
  if (!wall) return `M96 245 ${homePlate.x} ${homePlate.y} 592 245`;
  const limits = foul.length ? foul : wall;
  return path([limits[0], homePlate, limits.at(-1)!]);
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

function GroundRuleMarks({ context, wall }: { context: FrozenParkContext; wall: FieldPoint[] }) {
  if (!context.groundRules?.length) return null;
  return (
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
  );
}

function ModernEdges({
  context,
  boundary,
}: {
  context: FrozenParkContext;
  boundary: FieldPoint[];
}) {
  return (
    <>
      <ParkBackdrop context={context} />
      <ParkEdges context={context} />
      {context.quirks.some((q) => q.key === 'domed') && <ParkRoof boundary={boundary} />}
    </>
  );
}

function LegacyWall({ wall, outer }: { wall?: FieldPoint[]; outer?: FieldPoint[] }) {
  const d =
    wall && outer
      ? `${path(wall)} ${path([...outer].reverse()).replace('M', 'L')}Z`
      : 'M96 245Q343 64 592 245V229Q343 48 96 229Z';
  return <path className="field-wall" d={d} />;
}
