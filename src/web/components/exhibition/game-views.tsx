import type { ToastNotice } from '#components/ui/inline-toast';
import { playerDisplayName } from '#helpers/player-display-name';
import { gamePitcher, gamePlayers } from '#helpers/game-players';
import type { FieldAnimation, PitchIntervalSignal } from '#hooks/use-exhibition';
import type { ExhibitionSnapshot } from '#models/exhibition';
import '#styles/game/exhibition-views.css';
import { BallInPlay } from './ball-in-play.tsx';
import { Ballpark } from '#components/exhibition/field/ballpark';
import { StrikeZone } from '#components/exhibition/pitch/strike-zone';

interface GameViewsProps {
  exhibition: Extract<ExhibitionSnapshot, { status: 'playing' | 'final' }>;
  animation: FieldAnimation | null;
  pitchInterval?: PitchIntervalSignal | null;
  fieldReady: boolean;
  fieldInactiveDelayMs: number;
  fieldNotices: readonly ToastNotice[];
  onFieldNoticeExpire?: (notice: ToastNotice) => void;
}

export function GameViews({
  exhibition,
  animation,
  pitchInterval,
  fieldReady,
  fieldInactiveDelayMs,
  fieldNotices,
  onFieldNoticeExpire,
}: GameViewsProps) {
  const { away, home, atBat, latest, position } = exhibition;
  const batter = [...gamePlayers(away), ...gamePlayers(home)].find(
    ({ id }) => id === atBat.batterId,
  );
  const atBatSide =
    atBat.pitches.length > 0 ? (latest?.batting ?? position.batting) : position.batting;
  const pitcher = gamePitcher(
    atBatSide === 'away' ? home : away,
    atBat.pitches.length > 0 ? latest?.pitcherId : position.fielders?.P,
  );
  const ballInPlay = latest?.contact ? latest : exhibition.lastBallInPlay;

  return (
    <div className="exhibition-views">
      <Ballpark
        exhibition={exhibition}
        animation={animation}
        pitchInterval={pitchInterval}
        fieldReady={fieldReady}
        fieldInactiveDelayMs={fieldInactiveDelayMs}
        fieldNotices={fieldNotices}
        onFieldNoticeExpire={onFieldNoticeExpire}
      />
      <StrikeZone
        atBat={atBat}
        batterName={batter && playerDisplayName(batter)}
        throws={pitcher.throws}
        result={latest?.batterId === atBat.batterId ? latest.play?.outcome : undefined}
      />
      <BallInPlay
        event={ballInPlay}
        teams={exhibition}
        parkContext={exhibition.parkContext}
        stale={Boolean(ballInPlay && isEarlierPlay(exhibition, ballInPlay))}
      />
    </div>
  );
}

function isEarlierPlay(
  exhibition: GameViewsProps['exhibition'],
  contact: NonNullable<GameViewsProps['exhibition']['latest']>,
) {
  const { position } = exhibition;
  if (contact.inning !== position.inning || contact.batting !== position.batting) return true;
  if (exhibition.status === 'playing') {
    return (
      exhibition.recentPlays.filter(({ sequence, play }) => sequence > contact.sequence && play)
        .length >= 2
    );
  }
  const plays = exhibition.result.plays;
  const index = plays.findLastIndex((play) => play.contact !== undefined);
  return index >= 0 && plays.length - index > 2;
}
