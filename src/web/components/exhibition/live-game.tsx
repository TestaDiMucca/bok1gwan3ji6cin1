import { baseballCopy, playLabels } from '#copy/en/baseball';
import { exhibitionCopy as copy } from '#copy/en/exhibition';
import type { ExhibitionSnapshot, ExhibitionTeam } from '#models/exhibition';
import type { GamePitchEvent, PlateAppearanceEvent } from '#models/game-result';
import { GameViews } from './game-views.tsx';
import { InningTag } from './inning-tag.tsx';
import { Scorebug } from './scorebug.tsx';

interface LiveGameProps {
  exhibition: Extract<ExhibitionSnapshot, { status: 'playing' }>;
  animation: GamePitchEvent | null;
}

export function LiveGame({ exhibition, animation }: LiveGameProps) {
  const { away, home, position, latest } = exhibition;
  const { batting, batterId } = position;
  const batter = exhibition[batting].lineup.find(({ id }) => id === batterId);
  const pitcher = (batting === 'away' ? home : away).startingPitcher;
  const latestPitch = latest ? baseballCopy.pitchDescription(latest.pitch) : copy.firstPitchComing;

  return (
    <>
      <div className="live-board">
        <Scorebug teams={exhibition} position={position} />
        <dl className="live-matchup">
          <div><dt>{copy.atBat}</dt><dd title={batter?.name}>{batter?.name ?? copy.missing}</dd></div>
          <div><dt>{copy.pitching}</dt><dd title={pitcher.name}>{pitcher.name}</dd></div>
          <div className="latest-pitch"><dt>{copy.latestPitch}</dt><dd aria-label={copy.latestPitch} title={latestPitch}>{latestPitch}</dd></div>
        </dl>
      </div>
      <GameViews exhibition={exhibition} animation={animation} />
    </>
  );
}

export function RecentPlays({ exhibition }: Pick<LiveGameProps, 'exhibition'>) {
  const { away, home, recentPlays } = exhibition;
  const players = new Map([...away.lineup, ...home.lineup].map(({ id, name }) => [id, name]));

  return (
    <section className="play-log" aria-labelledby="recent-plays-title">
      <h2 id="recent-plays-title">{copy.recentPlays}</h2>
      {recentPlays.length === 0 ? <p>{copy.firstPlateAppearance}</p> : (
        <ol className="play-list">
          {recentPlays.map((event) => event.play && (
            <li key={event.sequence}>
                <InningTag batting={event.batting} inning={event.inning} /> {players.get(event.batterId)} ·{' '}
                {describeRecentPlay(event.play, event.batting === 'away' ? home : away, players)}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function describeRecentPlay(play: PlateAppearanceEvent, defense: ExhibitionTeam, players: ReadonlyMap<string, string>): string {
  const label = playLabels[play.outcome];
  if (!play.outsRecorded || !play.defense.length) return label;

  const fielders = play.defense.filter(({ fielder }, index) => play.defense[index - 1]?.fielder !== fielder)
    .map(({ fielder }) => {
      const player = fielder === 'P' ? defense.startingPitcher : defense.lineup.find(({ position }) => position === fielder);
      return player ? `${fielder} ${player.name}` : fielder;
    }).join(' → ');

  if (play.outcome === 'fieldersChoice') {
    const runner = play.defense.find(({ retires }) => retires)?.retires;
    return baseballCopy.forceOut(label, fielders, runner ? players.get(runner) : undefined);
  }
  return baseballCopy.fieldedOut(label, fielders);
}
