import type { AgeOverlayStyle } from '#models/artwork';

const underEyes = 'M37 61q6 3 12 0M63 61q6 3 12 0M34 57l-3 1m46 -1l3 1';
const cheeks = 'M39 67q-3 4-2 8M73 67q3 4 2 8M44 73l-2 5m26 -5l2 5';
const wrinkles = 'M41 38q15-4 30 0M40 42q16-4 32 0M48 47l1-3m14 3l-1-3';
const paths = {
  1: underEyes,
  2: `${underEyes} ${cheeks} ${wrinkles}`,
  3: `${underEyes} M38 64q5 2 10 0M64 64q5 2 10 0`,
  4: cheeks,
  5: wrinkles,
};

export function AgeOverlay({ style }: { style?: AgeOverlayStyle }) {
  if (!style) return null;
  return (
    <g
      data-portrait-age={style}
      fill="none"
      stroke="var(--portrait-ink)"
      strokeWidth="0.65"
      strokeLinecap="round"
      opacity=".28"
    >
      <path d={paths[style]} />
    </g>
  );
}
