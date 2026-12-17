import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { leaguePath, teamPath } from '#api/league-path';
import { ProfileBio } from '#components/layout/profile-bio';
import { quirkCopy } from '#copy/en/quirks';
import type { PlayerQuirk } from '#models/differentiation';
import { leagueCopy as copy } from '#copy/en/league';
import type { PlayerBiography, PlayerCareerStats } from '#models/league/league-stats';
import { playerTraitKeys, type PlayerTraits } from '#models/player-profile';
import { displayPositions } from '#components/players/position-display';
import { ScoutingPerformance } from './scouting-performance.tsx';
import type { WorldPlayer } from '#models/player-directory';
import { TraitChart } from '#components/league/trait-chart';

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

export function ScoutingReport({
  traits,
  grade,
  report,
  hasLeague = true,
  showPerformance = true,
}: {
  traits?: PlayerTraits;
  grade?: PlayerCareerStats['scoutingGrade'];
  report?: PlayerCareerStats['scouting'];
  hasLeague?: boolean;
  showPerformance?: boolean;
}) {
  return (
    <section className="league-panel" aria-labelledby="scouting-report-heading">
      <h3 id="scouting-report-heading">{copy.scoutingReport}</h3>
      {hasLeague && grade && !report && <p>{copy.scoutingGrade(grade)}</p>}
      <div className="scouting-report">
        <TraitChart
          axes={playerTraitKeys.map((key) => ({
            key,
            label: copy.traits[key],
            rating: traits?.[key],
          }))}
          label={copy.scoutingScale}
        />
        {showPerformance && <ScoutingPerformance report={report} hasLeague={hasLeague} />}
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
