import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { leaguePath, teamPath } from '#api/league-path';
import { ProfileBio } from '#components/layout/profile-bio';
import { quirkCopy } from '#copy/en/quirks';
import type { PlayerQuirk } from '#models/differentiation';
import { leagueCopy as copy } from '#copy/en/league';
import { scoutingCopy } from '#copy/en/scouting';
import { traitScale, traitScore } from '#helpers/trait-scale';
import type { PlayerBiography, PlayerCareerStats } from '#models/league/league-stats';
import { playerTraitKeys, type PlayerTraits } from '#models/player-profile';
import { displayPositions } from '#components/players/position-display';
import { ScoutingPerformance } from './scouting-performance.tsx';
import type { WorldPlayer } from '#models/player-directory';

export function PlayerBio({
  player,
  debut,
}: {
  player: PlayerCareerStats;
  debut?: WorldPlayer['debut'];
}) {
  const { position, biography = {} } = player;
  const labels = copy.biography;
  return (
    <PlayerProfileBio
      biography={biography}
      debut={debut}
      positions={[position, ...(biography.secondaryPositions ?? []), biography.twoWayPosition]}
      affiliation={[
        [
          labels.team,
          <Link to={teamPath(player.team, player.team.leagueId)}>{player.team.name}</Link>,
        ],
        [
          labels.league,
          player.leagueName && (
            <Link to={leaguePath(player.team.leagueId)}>{player.leagueName}</Link>
          ),
        ],
      ]}
    />
  );
}

export function PlayerProfileBio({
  biography,
  positions,
  affiliation = [],
  debut,
}: {
  biography: PlayerBiography;
  positions: readonly (string | undefined)[];
  affiliation?: readonly (readonly [string, ReactNode])[];
  debut?: WorldPlayer['debut'];
}) {
  const { nickname, hometown, age, height, weight, interests, bats, throws } = biography;
  const labels = copy.biography;
  const fields = [
    [labels.position, displayPositions(positions).join(' / ')],
    [labels.battingHand, bats && labels.hand[bats]],
    [labels.throwingHand, throws && labels.hand[throws]],
    [labels.nickname, nickname],
  ] as const;
  const debutField = [
    labels.debut,
    debut && (
      <>
        <Link
          to={teamPath({ ...debut.team, seasonNumber: debut.season.number }, debut.team.leagueId)}
        >
          {debut.team.name}
        </Link>
        {' · '}
        {debut.season.name}
      </>
    ),
  ] as const;
  const details = [
    [
      labels.hometown,
      biography.hometownId ? (
        <Link to={`/cities/${encodeURIComponent(biography.hometownId)}`}>{hometown}</Link>
      ) : (
        hometown
      ),
    ],
    [labels.age, age],
    [labels.height, height && labels.centimeters(height)],
    [labels.weight, weight && labels.kilograms(weight)],
    [labels.interests, interests?.join(' · ')],
  ] as const;
  return (
    <ProfileBio
      label={copy.playerBio}
      affiliation={[...affiliation, debutField]}
      fields={[...fields, ...details]}
      compact={[labels.debut]}
    />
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

export function ScoutingReport({
  traits,
  grade,
  report,
  hasLeague = true,
}: {
  traits?: PlayerTraits;
  grade?: PlayerCareerStats['scoutingGrade'];
  report?: PlayerCareerStats['scouting'];
  hasLeague?: boolean;
}) {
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
      {hasLeague && grade && !report && <p>{copy.scoutingGrade(grade)}</p>}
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
        <table className="scouting-scores">
          <colgroup>
            <col />
            <col className="scouting-rating-column" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">{scoutingCopy.trait}</th>
              <th scope="col">{scoutingCopy.rating}</th>
            </tr>
          </thead>
          <tbody>
            {entries.map(({ key, score }) => (
              <tr key={key}>
                <th scope="row">{copy.traits[key]}</th>
                <td>{score}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <ScoutingPerformance report={report} hasLeague={hasLeague} />
      </div>
    </section>
  );
}

export function PlayerQuirks({ quirks = [] }: { quirks?: readonly PlayerQuirk[] }) {
  return (
    <section className="league-panel" aria-labelledby="player-quirks-heading">
      <h3 id="player-quirks-heading">{quirkCopy.label}</h3>
      <ul className="quirk-badges" aria-label={quirkCopy.label}>
        {[
          { key: 'loveForTheGame', strength: 0 } as const,
          ...quirks.filter(({ key }) => key !== 'loveForTheGame'),
        ].map(({ key }) => (
          <li key={key}>{quirkCopy.player[key]}</li>
        ))}
      </ul>
    </section>
  );
}
