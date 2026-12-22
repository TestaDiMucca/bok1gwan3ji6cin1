import { useId } from 'react';
import type { WorldPark } from '#models/park';
import type { ParkSection } from '#models/park-layout';
import type { FieldPoint } from '#models/game-result';
import {
  foulOutline,
  sectionBoundaryPoints,
  parkBackdropPoints,
  parkTreePoints,
} from '#helpers/parks/layout';
import { ParkRoof } from '../../exhibition/field/park/roof.tsx';
import { parkCopy as copy } from '#copy/en/parks';
import '#styles/parks.css';
import '#styles/park-materials.css';

type Shape = Pick<WorldPark, 'wallDistances' | 'layout'> & Partial<Pick<WorldPark, 'quirks'>>;

const legacySection: ParkSection = { from: -45, to: 45, type: 'wall', material: 'neutral' };
const baseOffsetFeet = 90 / Math.sqrt(2);

function projectFeet(point: FieldPoint) {
  return { x: point.x, y: -point.y };
}

function line(points: readonly FieldPoint[]) {
  return points.map(({ x, y }, index) => `${index ? 'L' : 'M'}${x} ${y}`).join(' ');
}

function diagramViewBox(points: readonly FieldPoint[], domed: boolean) {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const left = Math.min(...xs) - 16;
  const top = Math.min(...ys) - (domed ? 60 : 16);
  const right = Math.max(...xs) + 16;
  const bottom = Math.max(...ys) + 16;
  return `${left} ${top} ${right - left} ${bottom - top}`;
}

export function ParkDiagram({ park }: { park: Shape }) {
  const id = useId();
  const sections = park.layout?.sections ?? [legacySection];
  const foul = foulOutline(park).map(projectFeet);
  const boundaries = sections.map((section) => {
    const points = sectionBoundaryPoints(park, section, 0, true).map(projectFeet);
    const backdrop = parkBackdropPoints(park, section).map(projectFeet);
    return { section, points, backdrop };
  });
  const points = boundaries.flatMap((boundary) => boundary.points);
  const home = projectFeet({ x: 0, y: 0 });
  const leftPole = foul[0] ?? points[0] ?? home;
  const rightPole = foul.at(-1) ?? points.at(-1) ?? home;
  const outline = foul.length ? foul : [leftPole, home, rightPole];
  const limits = new Map(
    sections.map(({ type, material }) => [
      type === 'wall' || type === 'fence' ? `${type}-${material}` : type,
      { type, material },
    ]),
  );
  const infield = [
    home,
    { x: baseOffsetFeet, y: -baseOffsetFeet },
    { x: 0, y: -2 * baseOffsetFeet },
    { x: -baseOffsetFeet, y: -baseOffsetFeet },
  ];
  const backdrop = boundaries.flatMap((boundary) => boundary.backdrop);
  const domed = Boolean(park.quirks?.some((q) => q.key === 'domed'));
  const viewBox = diagramViewBox([...points, ...outline, ...backdrop, home], domed);
  return (
    <figure className="park-diagram" data-park-family={park.layout?.family}>
      <svg viewBox={viewBox} role="img" aria-labelledby={id}>
        <title id={id}>{copy.preview}</title>
        {points.length > 0 && (
          <path className="field-grass" d={line([...points, ...outline.toReversed()]) + 'Z'} />
        )}
        {boundaries.map(({ section, backdrop: points }, index) => {
          return (
            <g key={index} aria-hidden="true">
              {park.layout?.backdrop === 'seating' && (
                <path className="park-diagram-seating park-stands" d={line(points)} />
              )}
              {(park.layout?.backdrop === 'trees' || section.type === 'treeline') && (
                <g className="park-diagram-trees">
                  {parkTreePoints(points).map((point, i) => (
                    <circle key={i} cx={point.x} cy={point.y - 4} r={4 + (i % 3)} />
                  ))}
                </g>
              )}
            </g>
          );
        })}
        {boundaries.map(({ section, points }, index) => (
          <path
            key={index}
            className={`park-boundary park-boundary-${section.type}`}
            data-park-material={section.material}
            d={line(points)}
          />
        ))}
        {domed && <ParkRoof boundary={points} />}
        {foul.length > 0 && <path className="park-foul-limit" d={line(foul)} />}
        <path className="field-dirt" d={line(infield) + 'Z'} />
        <path className="foul-lines" d={line([leftPole, home, rightPole])} />
      </svg>
      <figcaption>
        {copy.distances(
          park.wallDistances.leftField,
          park.wallDistances.centerField,
          park.wallDistances.rightField,
        )}
        {limits.size > 0 && (
          <ul className="park-diagram-legend">
            {[...limits].map(([key, { type, material }]) => (
              <li key={key}>
                <svg viewBox="0 0 24 6" aria-hidden="true">
                  <path
                    className={`park-boundary park-boundary-${type}`}
                    data-park-material={material}
                    d="M0 3H24"
                  />
                </svg>
                {copy.boundaryLegend[type]}
                {(type === 'wall' || type === 'fence') &&
                  material !== 'neutral' &&
                  ` · ${copy.materials[material]}`}
              </li>
            ))}
          </ul>
        )}
      </figcaption>
    </figure>
  );
}
