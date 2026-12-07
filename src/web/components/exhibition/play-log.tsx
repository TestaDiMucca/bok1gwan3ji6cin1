import { baseballCopy, playLabel, runnerPlayLabel } from '#copy/en/baseball';
import { exhibitionCopy as copy } from '#copy/en/exhibition';
import type { ExhibitionSnapshot } from '#models/exhibition';
import type { GameResult, PlateAppearanceEvent, RunnerPlayEvent } from '#models/game-result';
import { InningTag } from './inning-tag.tsx';

interface PlayLogProps {
  exhibition: Extract<ExhibitionSnapshot, { status: 'final' }>;
}

export function PlayLog({ exhibition: { away, home, result } }: PlayLogProps) {
  const names = new Map([...away.lineup, ...home.lineup].map(({ id, name }) => [id, name]));
  const byInning = new Map<number, (PlateAppearanceEvent | RunnerPlayEvent)[]>();
  for (const play of orderedLog(result)) {
    const inningPlays = byInning.get(play.inning);
    if (inningPlays) inningPlays.push(play);
    else byInning.set(play.inning, [play]);
  }
  const finalInning = Math.max(...byInning.keys());

  return (
    <section className="play-log" aria-labelledby="play-log-title">
      <h2 id="play-log-title">{copy.playLog}</h2>
      {[...byInning].map(([inning, plays]) => (
        <details key={inning} open={inning === finalInning}>
          <summary>{copy.inning(inning)}</summary>
          <ol className="play-list">
            {plays.map((play, index) => 'runnerId' in play ? (
              <li key={index}><InningTag batting={play.batting} inning={play.inning} /> {names.get(play.runnerId)} · {runnerPlayLabel(play)}</li>
            ) : (
              <li key={index}>
                <details>
                  <summary>
                    <InningTag batting={play.batting} inning={play.inning} /> {names.get(play.batterId)} · {playLabel(play)}
                    {play.contact && ` · ${play.contact.launchAngle}°${play.contact.fielder ? ` · ${play.contact.fielder}` : ''}`}
                    {play.scoredPlayerIds.length > 0 && ` · ${copy.scored(play.scoredPlayerIds.map((id) => names.get(id)).join(', '))}`}
                  </summary>
                  <ol className="pitch-list">
                    {play.pitches.map((pitch, pitchIndex) => (
                      <li key={pitchIndex}>
                        {pitch.countBefore.balls}–{pitch.countBefore.strikes} · {baseballCopy.pitchDescription(pitch)}
                      </li>
                    ))}
                  </ol>
                </details>
              </li>
            ))}
          </ol>
        </details>
      ))}
    </section>
  );
}

function orderedLog({ plays, runnerPlays = [] }: GameResult) {
  const entries: (PlateAppearanceEvent | RunnerPlayEvent)[] = [];
  let cursor = 0;
  for (let index = 0; index <= plays.length; index++) {
    while (runnerPlays[cursor]?.afterPlateAppearances === index) entries.push(runnerPlays[cursor++]);
    if (index < plays.length) entries.push(plays[index]);
  }
  return entries;
}
