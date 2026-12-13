import { advanceLabel, playLabel } from '#copy/en/baseball/baseball';
import { gamePlayers } from '#helpers/game-players';
import { exhibitionCopy as copy, scoreCopy } from '#copy/en/exhibition';
import type { ExhibitionFixture } from '#models/exhibition';
import { modeledContactDistanceFeet } from '#helpers/parks/geometry';
import type { FrozenParkContext } from '#models/park';
import type { GamePitchEvent, PlateAppearanceEvent } from '#models/game-result';
import { InningTag } from './inning-tag.tsx';

interface BallInPlayProps {
  event: GamePitchEvent | null;
  teams: Pick<ExhibitionFixture, 'away' | 'home'>;
  parkContext?: FrozenParkContext;
  stale: boolean;
}

export function BallInPlay({ event, teams, parkContext, stale }: BallInPlayProps) {
  const play = event?.play;
  const angle = play?.contact?.launchAngle;
  const contact = event?.contact;
  const distance =
    contact && (contact.kind === 'flyBall' || contact.kind === 'lineDrive')
      ? Math.round(modeledContactDistanceFeet(contact, parkContext))
      : undefined;
  const runs = play?.scoredPlayerIds.length;

  return (
    <section className="play-result" data-stale={stale} aria-labelledby="play-result-title">
      <h2 id="play-result-title">{copy.ballInPlay}</h2>
      <PlayContext event={event} teams={teams} />
      <p className="play-outcome">{play ? playLabel(play) : copy.missing}</p>
      <dl className="play-details">
        <div>
          <dt>{copy.launchAngle}</dt>
          <dd>{angle === undefined ? copy.missing : <>{angle}°</>}</dd>
        </div>
        <div>
          <dt>{copy.projectedDistance}</dt>
          <dd>{distance === undefined ? copy.missing : copy.feet(distance)}</dd>
        </div>
        <div>
          <dt>{copy.runsScored}</dt>
          <dd>{runs ?? copy.missing}</dd>
        </div>
        <FieldingDetail play={play} />
      </dl>
    </section>
  );
}

function PlayContext({ event, teams }: Pick<BallInPlayProps, 'event' | 'teams'>) {
  if (!event) return <p className="play-context">{copy.waitingForContact}</p>;

  const batter = gamePlayers(teams[event.batting]).find(({ id }) => id === event.batterId);
  return (
    <p className="play-context" title={batter?.name}>
      <InningTag batting={event.batting} inning={event.inning} /> {batter?.name ?? scoreCopy.batter}
    </p>
  );
}

function FieldingDetail({ play }: { play?: PlateAppearanceEvent }) {
  const defense = play?.defense ?? [];
  const fielding = defense
    .filter(({ fielder }, index) => defense[index - 1]?.fielder !== fielder)
    .map(({ fielder }) => fielder)
    .join(' → ');
  const coverage = play?.coverage?.map(({ fielder }) => fielder).join(', ');
  const advances =
    play?.outcome === 'groundout'
      ? play.runners.filter(({ from, result }) => from > 0 && result !== 'out')
      : [];

  return (
    <div className="fielding-credit">
      <dt>{copy.fielding}</dt>
      <dd>
        {fielding && play ? (
          <>
            <strong>{fielding}</strong> · {fieldingResult(play)}
          </>
        ) : (
          copy.missing
        )}
        {advances.map(({ playerId, to }) => (
          <span className="fielding-advance" key={playerId}>
            {advanceLabel(to)}
          </span>
        ))}
        {coverage && (
          <>
            <br />
            {copy.fieldingCoverage} · {coverage}
          </>
        )}
      </dd>
    </div>
  );
}

function fieldingResult({ defense, outsRecorded, heldRunnerIds }: PlateAppearanceEvent) {
  if (outsRecorded > 1) return copy.fieldingOuts(outsRecorded);
  if (defense.some(({ retires }) => retires)) {
    const first = defense[0]?.fielder;
    return defense.length > 1 && (first === 'LF' || first === 'CF' || first === 'RF')
      ? copy.outfieldAssist
      : copy.outRecorded;
  }
  return heldRunnerIds?.length ? copy.runnersHeld(heldRunnerIds.length) : copy.ballReturned;
}
