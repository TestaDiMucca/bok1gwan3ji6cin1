import type { CSSProperties } from 'react';
import club from '/assets/defaults/logos/club.svg?raw';
import league from '/assets/defaults/logos/league.svg?raw';
import {
  portraitHeight,
  portraitViewBox,
  portraitWidth,
  readSvgPiece,
} from '../../assets/portraits/svg-piece.ts';
import '#styles/portraits.css';

const artwork = {
  club: readSvgPiece(club, 'club.svg'),
  league: readSvgPiece(league, 'league.svg'),
};

export function SampleMark({
  kind,
  color,
  secondaryColor = color,
}: {
  kind: 'league' | 'club';
  color: string;
  secondaryColor?: string;
}) {
  return (
    <svg
      className="portrait-sample-mark"
      viewBox={portraitViewBox}
      width={portraitWidth}
      height={portraitHeight}
      aria-hidden="true"
      style={{ '--portrait-ink': color, '--portrait-secondary': secondaryColor } as CSSProperties}
    >
      {artwork[kind]}
    </svg>
  );
}
