import type { ReactNode } from 'react';
import '#styles/league.css';

type BioField = readonly [string, ReactNode];

export function ProfileBio({
  label,
  affiliation,
  fields,
  compact = [],
}: {
  label: string;
  affiliation: readonly BioField[];
  fields: readonly BioField[];
  compact?: readonly string[];
}) {
  return (
    <dl className="player-bio" aria-label={label}>
      {[affiliation, fields].map((row, index) => (
        <div className="player-bio-row" key={index}>
          {row
            .filter(([, value]) => value != null && value !== '')
            .map(([name, value]) => (
              <div key={name} className={compact.includes(name) ? 'player-bio-compact' : undefined}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
        </div>
      ))}
    </dl>
  );
}
