import { PortraitAppearance } from '#components/portraits/appearance';
import { baseballCopy, playLabel, runnerPlayLabel } from '#copy/en/baseball/baseball';
import { exhibitionCopy as copy } from '#copy/en/exhibition';
import { gamePitcher, gamePlayers } from '#helpers/game-players';
import type { ExhibitionSnapshot, ExhibitionTeam } from '#models/exhibition';
import type { ActiveFielders, PlateAppearanceEvent } from '#models/game-result';
import { InningTag } from './inning-tag.tsx';
import { Scorebug } from './scorebug.tsx';
import { SubstitutionLog } from '#components/exhibition/play-log/substitution-log';

interface LiveGameProps {
  exhibition: Extract<ExhibitionSnapshot, { status: 'playing' }>;
}

export function LiveGame({ exhibition }: LiveGameProps) {
  const { away, home, position, latest } = exhibition;
  const { batting, batterId } = position;
  const batter = gamePlayers(exhibition[batting]).find(({ id }) => id === batterId);
  const pitcher = gamePitcher(batting === 'away' ? home : away, position.fielders?.P);
  const latestPitch = latest ? baseballCopy.pitchDescription(latest.pitch) : copy.firstPitchComing;

  return (
    <div className="live-board">
      <Scorebug teams={exhibition} position={position} />
      <dl className="live-matchup">
        <div>
          <dt>{copy.atBat}</dt>
          <dd className="portrait-identity" title={batter?.name}>
            {batter && (
              <PortraitAppearance
                player={exhibition.playerAppearance?.[batter.id] ?? batter}
                identity={exhibition[batting]}
              />
            )}
            <span>{batter?.name ?? copy.missing}</span>
          </dd>
        </div>
        <div>
          <dt>{copy.pitching}</dt>
          <dd className="portrait-identity" title={pitcher.name}>
            <PortraitAppearance
              player={exhibition.playerAppearance?.[pitcher.id] ?? pitcher}
              identity={batting === 'away' ? home : away}
            />
            <span>{pitcher.name}</span>
          </dd>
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

export function RecentPlays({ exhibition }: Pick<LiveGameProps, 'exhibition'>) {
  const { away, home, recentPlays } = exhibition;
  const players = new Map(
    [...gamePlayers(away), ...gamePlayers(home)].map(({ id, name }) => [id, name]),
  );

  return (
    <section className="play-log" aria-labelledby="recent-plays-title">
      <h2 id="recent-plays-title">{copy.recentPlays}</h2>
      {recentPlays.length === 0 ? (
        <p>{copy.firstPlateAppearance}</p>
      ) : (
        <ol className="play-list">
          {recentPlays.map(
            ({
              sequence,
              batting,
              inning,
              batterId,
              play,
              runnerPlay,
              substitutions,
              fielders,
              injuries,
            }) => (
              <li key={sequence}>
                <InningTag batting={batting} inning={inning} />{' '}
                {substitutions && <SubstitutionLog changes={substitutions} names={players} />}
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
                  </>
                )}
                {injuries?.map(({ playerId, gamesOut }) => (
                  <div key={playerId}>
                    {copy.gameInjury(players.get(playerId) ?? playerId, gamesOut)}
                  </div>
                ))}
              </li>
            ),
          )}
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
    return id
      ? players.get(id)
      : (position === 'P'
          ? defense.startingPitcher
          : defense.lineup.find((player) => player.position === position)
        )?.name;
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
