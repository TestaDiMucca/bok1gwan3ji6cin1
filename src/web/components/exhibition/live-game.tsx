import type { PlayerAppearance } from '#models/artwork';
import { playerDisplayName } from '#helpers/player-display-name';
import { PlayerPreview } from '#components/players/player-preview';
import { gamePlayerCard } from '#components/players/game-player-card';
import {
  IdentityMark,
  JerseyColorContext,
  PortraitAppearance,
} from '#components/portraits/appearance';
import {
  baseballCopy,
  incidentLabel,
  playLabel,
  runnerPlayLabel,
} from '#copy/en/baseball/baseball';
import { exhibitionCopy as copy } from '#copy/en/exhibition';
import { BatterRosterStats, PitcherRosterStats } from '#components/league/teams/roster-stats';
import { gamePitcher, gamePlayers } from '#helpers/game-players';
import type { ExhibitionSnapshot, ExhibitionTeam } from '#models/exhibition';
import type { ActiveFielders, PlateAppearanceEvent } from '#models/game-result';
import type { ReactNode } from 'react';
import { InningTag } from './inning-tag.tsx';
import { Scorebug } from './scorebug.tsx';
import { SubstitutionLog } from '#components/exhibition/play-log/substitution-log';
import { CivicBoostBadge, PlayModifierBadges } from './modifier-badges.tsx';
import type { AdminGameModifiers } from '#models/game-modifiers';

interface LiveGameProps {
  exhibition: Extract<ExhibitionSnapshot, { status: 'playing' }>;
  worldPlayers?: boolean;
}

export function LiveGame({ exhibition, worldPlayers }: LiveGameProps) {
  const { away, home, position, latest } = exhibition;
  const { batting, batterId } = position;
  const batter = gamePlayers(exhibition[batting]).find(({ id }) => id === batterId);
  const defense = batting === 'away' ? home : away;
  const pitcher = gamePitcher(defense, position.fielders?.P);
  const latestPitch = latest?.pitch
    ? baseballCopy.pitchDescription(latest.pitch)
    : copy.firstPitchComing;

  return (
    <div className="live-board">
      <Scorebug teams={exhibition} position={position} />
      <dl className="live-matchup">
        <div>
          <dt>{copy.atBat}</dt>
          <JerseyColorContext.Provider value={batting === 'away' ? '#e4eeed' : undefined}>
            <MatchupPlayer
              worldPlayers={worldPlayers}
              player={batter}
              inning={position.inning}
              team={exhibition[batting]}
              appearance={exhibition.playerAppearance?.[batterId]}
              stats={<BatterRosterStats stats={exhibition.seasonBox?.[batterId]?.batting} />}
            />
          </JerseyColorContext.Provider>
        </div>
        <div>
          <dt>{copy.pitching}</dt>
          <JerseyColorContext.Provider value={batting === 'home' ? '#e4eeed' : undefined}>
            <MatchupPlayer
              worldPlayers={worldPlayers}
              player={pitcher}
              inning={position.inning}
              team={defense}
              appearance={exhibition.playerAppearance?.[pitcher.id]}
              stats={<PitcherRosterStats stats={exhibition.seasonBox?.[pitcher.id]?.pitching} />}
            />
          </JerseyColorContext.Provider>
        </div>
        <div className="latest-pitch">
          <dt>{copy.latestPitch}</dt>
          <dd aria-label={copy.latestPitch} title={latestPitch}>
            {latestPitch}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function MatchupPlayer({
  player,
  inning,
  team,
  appearance,
  worldPlayers,
  stats,
}: {
  player?: Parameters<typeof gamePlayerCard>[0];
  inning: number;
  team: ExhibitionTeam;
  appearance?: PlayerAppearance;
  worldPlayers?: boolean;
  stats: ReactNode;
}) {
  if (!player) return <dd>{copy.missing}</dd>;
  const card = gamePlayerCard(player, team, appearance);
  return (
    <dd className="portrait-identity">
      <PortraitAppearance player={card} identity={team} />
      <IdentityMark kind="club" identity={team} />
      <span className="league-roster-identity">
        <span className="league-roster-name">
          <PlayerPreview
            player={card}
            href={
              worldPlayers || team.leagueId ? `/player/${encodeURIComponent(player.id)}` : undefined
            }
          />
          <CivicBoostBadge boost={player.civicBoost} inning={inning} />
        </span>
        {stats}
      </span>
    </dd>
  );
}

export function RecentPlays({
  exhibition,
  adminModifiers,
}: Pick<LiveGameProps, 'exhibition'> & { adminModifiers?: AdminGameModifiers }) {
  const { away, home, recentPlays } = exhibition;
  const players = new Map(
    [...gamePlayers(away), ...gamePlayers(home)].map((player) => [
      player.id,
      playerDisplayName(player),
    ]),
  );

  return (
    <section className="play-log" aria-labelledby="recent-plays-title">
      <h2 id="recent-plays-title">{copy.recentPlays}</h2>
      {recentPlays.length === 0 ? (
        <p>{copy.firstPlateAppearance}</p>
      ) : (
        <ol className="play-list">
          {recentPlays.map((event) => {
            const {
              sequence,
              batting,
              inning,
              batterId,
              pitcherId,
              play,
              runnerPlay,
              runnerPlays,
              incident,
              substitutions,
              fielders,
              injuries,
              ejection,
              managerEjection,
            } = event;
            return (
              <li key={sequence}>
                <InningTag batting={batting} inning={inning} />{' '}
                {substitutions && <SubstitutionLog changes={substitutions} names={players} />}
                {event.type === 'automaticOut' && <>{copy.automaticOut(event.slot + 1)} </>}
                {incident && <>{incidentLabel(incident)} </>}
                {(runnerPlay || play) && (
                  <>
                    {players.get(runnerPlay?.runnerId ?? batterId)} ·{' '}
                    {runnerPlay
                      ? runnerPlayLabel(runnerPlay)
                      : play &&
                        describeRecentPlay(
                          play,
                          batting === 'away' ? home : away,
                          players,
                          fielders,
                        )}
                    <PlayModifierBadges
                      modifiers={adminModifiers}
                      play={{ batterId, batting, inning }}
                      pitcherId={pitcherId}
                      teams={{ away, home }}
                    />
                    {runnerPlays?.map((extra) => (
                      <span key={extra.runnerId}>
                        {' '}
                        · {players.get(extra.runnerId) ?? extra.runnerId} · {runnerPlayLabel(extra)}
                      </span>
                    ))}
                  </>
                )}
                {injuries?.map(({ playerId, gamesOut }) => (
                  <div key={playerId}>
                    {copy.gameInjury(players.get(playerId) ?? playerId, gamesOut)}
                  </div>
                ))}
                {ejection && (
                  <div>
                    {copy.gameEjection(players.get(ejection.playerId) ?? ejection.playerId)}
                  </div>
                )}
                {managerEjection && (
                  <div>
                    {copy.gameManagerEjection}
                    {managerEjection.actingCoachName && (
                      <> · {copy.actingCoach(managerEjection.actingCoachName)}</>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function describeRecentPlay(
  play: PlateAppearanceEvent,
  defense: ExhibitionTeam,
  players: ReadonlyMap<string, string>,
  fielders?: ActiveFielders,
): string {
  const label = playLabel(play);
  const nameAt = (position: keyof ActiveFielders) => {
    const id = fielders?.[position];
    if (id) return players.get(id);
    const player =
      position === 'P'
        ? defense.startingPitcher
        : defense.lineup.find((player) => player.position === position);
    return player && playerDisplayName(player);
  };
  const errorPosition =
    play.outcome === 'reachedOnError' ? play.contact?.fielding?.fielder : undefined;
  if (errorPosition) {
    const name = nameAt(errorPosition);
    return baseballCopy.fieldingError(name ? `${errorPosition} ${name}` : errorPosition);
  }
  if (!play.outsRecorded || !play.defense.length) return label;

  const touches = play.defense
    .filter(({ fielder }, index) => play.defense[index - 1]?.fielder !== fielder)
    .map(({ fielder }) => {
      const name = nameAt(fielder);
      return name ? `${fielder} ${name}` : fielder;
    })
    .join(' → ');

  if (play.outcome === 'fieldersChoice') {
    const runner = play.defense.find(({ retires }) => retires)?.retires;
    return baseballCopy.forceOut(label, touches, runner ? players.get(runner) : undefined);
  }
  return baseballCopy.fieldedOut(label, touches);
}
