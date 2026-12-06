import { playLabels } from '#copy/en/baseball';
import { exhibitionCopy as copy, scoreCopy } from '#copy/en/exhibition';
import type { ExhibitionFixture } from '#models/exhibition';
import type { DefensiveTouch, GamePitchEvent } from '#models/game-result';
import { InningTag } from './inning-tag.tsx';

interface BallInPlayProps {
  event: GamePitchEvent | null;
  teams: Pick<ExhibitionFixture, 'away' | 'home'>;
}

export function BallInPlay({ event, teams }: BallInPlayProps) {
  const play = event?.play;
  const angle = play?.contact?.launchAngle;
  const runs = play?.scoredPlayerIds.length;

  return (
    <section className="play-result" aria-labelledby="play-result-title">
      <h2 id="play-result-title">{copy.ballInPlay}</h2>
      <PlayContext event={event} teams={teams} />
      <p className="play-outcome">{play ? playLabels[play.outcome] : copy.missing}</p>
      <dl className="play-details">
        <div><dt>{copy.launchAngle}</dt><dd>{angle === undefined ? copy.missing : <>{angle}°</>}</dd></div>
        <div><dt>{copy.runsScored}</dt><dd>{runs ?? copy.missing}</dd></div>
        <FieldingDetail defense={play?.defense ?? []} />
      </dl>
    </section>
  );
}

function PlayContext({ event, teams }: BallInPlayProps) {
  if (!event) return <p className="play-context">{copy.waitingForContact}</p>;

  const batter = teams[event.batting].lineup.find(({ id }) => id === event.batterId);
  return <p className="play-context" title={batter?.name}><InningTag batting={event.batting} inning={event.inning} /> {batter?.name ?? scoreCopy.batter}</p>;
}

function FieldingDetail({ defense }: { defense: readonly DefensiveTouch[] }) {
  const fielding = defense.filter(({ fielder }, index) => defense[index - 1]?.fielder !== fielder)
    .map(({ fielder }) => fielder).join(' → ');

  return (
    <div className="fielding-credit"><dt>{copy.fielding}</dt><dd>
      {fielding ? <><strong>{fielding}</strong> · {defense.some(({ retires }) => retires) ? copy.outRecorded : copy.ballReturned}</> : copy.missing}
    </dd></div>
  );
}
