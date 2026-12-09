import { leagueCopy as copy } from '#copy/en/league';
import { traitScale, traitScore } from '#helpers/trait-scale';
import type { PlayerCareerStats } from '#models/league/league-stats';
import { playerTraitKeys, type PlayerTraits } from '#models/player-profile';

export function PlayerBio({ player }: { player: PlayerCareerStats }) {
  const { position, biography = {} } = player;
  const { nickname, hometown, age, height, weight, hobbies, bats, throws, secondaryPositions } =
    biography;
  const labels = copy.biography;
  const positions = [...new Set([position, ...(secondaryPositions ?? [])])]
    .filter(Boolean)
    .join(' / ');
  const fields = [
    [labels.position, positions],
    [labels.battingHand, bats && labels.hand[bats]],
    [labels.throwingHand, throws && labels.hand[throws]],
    [labels.nickname, nickname],
    [labels.hometown, hometown],
    [labels.age, age],
    [labels.height, height && labels.centimeters(height)],
    [labels.weight, weight && labels.kilograms(weight)],
    [labels.hobbies, hobbies],
  ] as const;
  return (
    <dl className="player-bio" aria-label={copy.playerBio}>
      {fields
        .filter(([, value]) => Boolean(value))
        .map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  );
}

const center = { x: 170, y: 111 };
const radius = 83;
const rings = [2, 4, 6, 8, 10];
const axes = playerTraitKeys.map((key, index) => ({
  key,
  angle: (index * 2 * Math.PI) / playerTraitKeys.length - Math.PI / 2,
}));

function point(angle: number, radius: number) {
  return { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius };
}

function polygon(points: readonly (typeof center)[]) {
  return points.map(({ x, y }) => `${x},${y}`).join(' ');
}

export function ScoutingReport({ traits }: { traits?: PlayerTraits }) {
  const entries = axes.map(({ key, angle }) => {
    const rating = traits?.[key];
    const score = traitScore(Number.isFinite(rating) ? rating : undefined);
    return {
      key,
      score,
      end: point(angle, radius),
      label: point(angle, radius + 12),
      value: point(angle, (radius * score) / traitScale.maximum),
    };
  });
  return (
    <section className="league-panel" aria-labelledby="scouting-report-heading">
      <h3 id="scouting-report-heading">{copy.scoutingReport}</h3>
      <div className="scouting-report">
        <svg
          className="scouting-chart"
          viewBox="0 0 340 214"
          role="img"
          aria-label={copy.scoutingScale}
        >
          <g className="scouting-grid">
            {rings.map((ring) => (
              <polygon
                key={ring}
                points={polygon(
                  axes.map(({ angle }) => point(angle, (radius * ring) / traitScale.maximum)),
                )}
              />
            ))}
            {entries.map(({ key, end }) => (
              <line key={key} x1={center.x} y1={center.y} x2={end.x} y2={end.y} />
            ))}
          </g>
          <polygon className="scouting-area" points={polygon(entries.map(({ value }) => value))} />
          {entries.map(({ key, label, value }) => (
            <g key={key}>
              <circle className="scouting-point" cx={value.x} cy={value.y} r="3.5" />
              <text
                x={label.x}
                y={label.y + 4}
                textAnchor={
                  label.x < center.x - 1 ? 'end' : label.x > center.x + 1 ? 'start' : 'middle'
                }
              >
                {copy.traits[key]}
              </text>
            </g>
          ))}
        </svg>
        <dl className="scouting-scores">
          {entries.map(({ key, score }) => (
            <div key={key}>
              <dt>{copy.traits[key]}</dt>
              <dd>{score}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
