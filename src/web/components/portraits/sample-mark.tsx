import { letterForTeam } from '#helpers/letter-logo';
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

const letterFiles = import.meta.glob<string>('/assets/defaults/logos/letters/*.svg', {
  eager: true,
  query: '?raw',
  import: 'default',
});
const letters = Object.fromEntries(
  Object.entries(letterFiles).map(([path, source]) => [
    path.split('/').at(-1)!.slice(0, -4),
    readSvgPiece(source, path),
  ]),
);

const artwork = {
  club: readSvgPiece(club, 'club.svg'),
  league: readSvgPiece(league, 'league.svg'),
};

export function SampleMark({
  kind,
  color,
  secondaryColor = color,
  letterName,
}: {
  kind: 'league' | 'club';
  color: string;
  secondaryColor?: string;
  letterName?: string;
}) {
  return (
    <svg
      className="portrait-sample-mark"
      viewBox={portraitViewBox}
      width={portraitWidth}
      height={portraitHeight}
      aria-hidden="true"
      style={
        {
          '--portrait-ink': color,
          '--portrait-primary': color,
          '--portrait-secondary': secondaryColor,
        } as CSSProperties
      }
    >
      {(kind === 'club' && letterName && letters[letterForTeam(letterName) ?? '']) || artwork[kind]}
    </svg>
  );
}
