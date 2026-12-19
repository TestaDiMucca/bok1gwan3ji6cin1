export function StoreWindow({ variant, lit }: { variant: number; lit: boolean }) {
  const glass = lit ? '#ffd58c' : '#8ebbc9';
  return (
    <g stroke="#41434a" strokeWidth="3" fill={glass}>
      {variant === 0 ? (
        <>
          <rect className="street-glass" x="17" y="110" width="58" height="60" />
          <path d="M46 110 V170 M17 139 H75" />
        </>
      ) : variant === 1 ? (
        <>
          <rect className="street-glass" x="24" y="113" width="44" height="55" />
          <path d="M46 113 V168" />
          <path d="M12 111 H24 V170 H12 Z M68 111 H80 V170 H68 Z" fill="#695348" strokeWidth="2" />
          <path
            d="M14 122 H22 M14 133 H22 M14 144 H22 M14 155 H22 M70 122 H78 M70 133 H78 M70 144 H78 M70 155 H78"
            stroke="#b79b80"
            strokeWidth="1.5"
          />
        </>
      ) : (
        <>
          <rect className="street-glass" x="16" y="112" width="27" height="57" />
          <rect className="street-glass" x="49" y="112" width="27" height="57" />
        </>
      )}
    </g>
  );
}

export function StoreDoor({ variant, lit }: { variant: number; lit: boolean }) {
  const glass = lit ? '#ffd58c' : '#86a8b1';
  return (
    <g stroke="#41434a" strokeWidth="3">
      <path
        d={
          variant === 0
            ? 'M99 190 V112 H151 V190 Z'
            : variant === 1
              ? 'M99 190 V129 Q125 94 151 129 V190 Z'
              : 'M96 190 V113 H156 V190 Z'
        }
        fill="#654d43"
      />
      <rect className="street-glass" x="108" y="128" width="34" height="34" fill={glass} />
      <circle cx={variant === 2 ? 126 : 146} cy="173" r="3" fill="#d9b86b" />
    </g>
  );
}

function signLines(name: string) {
  const words = name.trim().split(/\s+/);
  if (name.length <= 19 || words.length === 1) return [name];
  const positions = words
    .slice(0, -1)
    .reduce<number[]>((ends, word) => [...ends, (ends.at(-1) ?? -1) + word.length + 1], []);
  const center = name.length / 2;
  const split = positions.reduce((best, end) =>
    Math.abs(end - center) < Math.abs(best - center) ? end : best,
  );
  return [words.join(' ').slice(0, split), words.join(' ').slice(split + 1)];
}

export function StoreSign({
  variant,
  name,
  banner,
}: {
  variant: number;
  name: string;
  banner: string | null;
}) {
  const shape = [
    'M12 46 H168 V82 H12 Z',
    'M12 50 Q90 38 168 50 V83 H12 Z',
    'M18 44 H162 L170 82 H10 Z',
  ][variant];
  return (
    <g>
      <path d={shape} fill="#f1dfb2" stroke="#41434a" strokeWidth="3" />
      {banner ? (
        <image
          x="28"
          y="48"
          width="124"
          height="32"
          href={'data:image/svg+xml,' + encodeURIComponent(banner)}
        />
      ) : (
        signLines(name).map((line, index, lines) => (
          <text
            key={index}
            x="90"
            y={lines.length === 1 ? 70 : 61 + 15 * index}
            textAnchor="middle"
            fontSize="14"
            fill="#31333a"
            textLength={line.length > 19 ? 140 : undefined}
            lengthAdjust="spacingAndGlyphs"
          >
            {line.length > 27 ? line.slice(0, 26) + '…' : line}
          </text>
        ))
      )}
    </g>
  );
}

export function StoreDetail({ variant }: { variant: number }) {
  return (
    <g fill="#d9b86b" stroke="#41434a" strokeWidth="2">
      {variant === 0 ? (
        <path d="M10 96 H84 L77 107 H17 Z" />
      ) : variant === 1 ? (
        <>
          <circle cx="15" cy="99" r="5" />
          <circle cx="80" cy="99" r="5" />
        </>
      ) : (
        <path d="M10 99 L84 99 L75 107 H19 Z M20 99 L25 107 M40 99 L45 107 M60 99 L65 107" />
      )}
      <path d="M7 191 H173 V199 H7 Z" fill="#77777a" />
    </g>
  );
}
