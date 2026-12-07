import type { FieldAnimation } from '#hooks/use-exhibition';
import type { ExhibitionSnapshot } from '#models/exhibition';
import '#styles/exhibition-views.css';
import { BallInPlay } from './ball-in-play.tsx';
import { Ballpark } from './ballpark.tsx';
import { StrikeZone } from './strike-zone.tsx';

interface GameViewsProps {
  exhibition: Extract<ExhibitionSnapshot, { status: 'playing' | 'final' }>;
  animation: FieldAnimation | null;
}

export function GameViews({ exhibition, animation }: GameViewsProps) {
  const { away, home, atBat, latest, position } = exhibition;
  const batter = [...away.lineup, ...home.lineup].find(({ id }) => id === atBat.batterId);
  const pitcher = (latest?.batting ?? position.batting) === 'away' ? home.startingPitcher : away.startingPitcher;

  return (
    <div className="exhibition-views">
      <Ballpark exhibition={exhibition} animation={animation} />
      <StrikeZone atBat={atBat} batterName={batter?.name} throws={pitcher.throws} />
      <BallInPlay event={latest?.contact ? latest : exhibition.lastBallInPlay} teams={exhibition} />
    </div>
  );
}
