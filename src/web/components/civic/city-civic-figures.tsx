import { Link } from 'react-router';
import { SignalHigh, SignalLow, SignalMedium } from 'lucide-react';
import { EntityAdminTitle } from '#components/management/entity-admin-menu';
import { civicFigurePath } from '#components/management/worlds/world-management-navigation';
import { civicCopy as copy } from '#copy/en/civic';
import type { PublicCivicFigure } from '#models/world/civic';
import type { InterestOption } from '#models/world-enrichment';
import { CivicPortrait } from './civic-portrait.tsx';
import '#styles/civic.css';

const influenceIcons = { low: SignalLow, medium: SignalMedium, high: SignalHigh };

export function CityCivicFigures({
  figures,
  interests,
  cityId,
}: {
  figures: readonly PublicCivicFigure[];
  interests: readonly InterestOption[];
  cityId: string;
}) {
  const names = new Map(interests.map(({ id, name }) => [id, name]));
  return (
    <section className="league-panel city-civic-panel" aria-labelledby="city-civic-heading">
      <h2 id="city-civic-heading">{copy.here}</h2>
      {figures.length ? (
        <ul className="city-detail-cards city-civic-list">
          {figures.map((figure) => (
            <CivicCard
              key={figure.id}
              figure={figure}
              interestNames={figure.interests
                .map((id) => names.get(id))
                .filter(Boolean)
                .join(', ')}
              visiting={figure.hometown.id !== cityId}
            />
          ))}
        </ul>
      ) : (
        <p>{copy.noVisits}</p>
      )}
    </section>
  );
}

function CivicCard({
  figure,
  interestNames,
  visiting,
}: {
  figure: PublicCivicFigure;
  interestNames: string;
  visiting: boolean;
}) {
  const Icon = influenceIcons[figure.influenceLevel];
  const influence = copy.influenceLabel(copy.influenceLevels[figure.influenceLevel]);
  return (
    <li className="civic-card">
      <CivicPortrait recipe={figure.portrait} gender={figure.gender} />
      <div className="civic-card-details">
        <EntityAdminTitle entity={figure.name} editTo={civicFigurePath(figure.id)}>
          <strong>{figure.name}</strong>
          <span className="civic-influence" role="img" aria-label={influence} title={influence}>
            <Icon size={16} aria-hidden="true" />
          </span>
        </EntityAdminTitle>
        {visiting && (
          <>
            <p>
              {copy.hometown}{' '}
              <Link to={`/cities/${encodeURIComponent(figure.hometown.id)}`}>
                {figure.hometown.name}
              </Link>
            </p>
            <p>{copy.arrived(figure.arrival)}</p>
          </>
        )}
        {interestNames && <p>{interestNames}</p>}
        {figure.favorites.length > 0 && (
          <p>
            {copy.favorites}{' '}
            {figure.favorites.map(({ id, name }, index) => (
              <span key={id}>
                {index > 0 && ', '}
                <Link to={`/player/${encodeURIComponent(id)}`}>{name}</Link>
              </span>
            ))}
          </p>
        )}
      </div>
    </li>
  );
}
