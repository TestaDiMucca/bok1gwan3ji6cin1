import { Handshake } from 'lucide-react';
import { Link } from 'react-router';
import { cityEconomyCopy as copy } from '#copy/en/city-economy';
import { businessSizes, type PublicCityBusiness } from '#models/city-economy';

export function CityBusinessList({ businesses }: { businesses: readonly PublicCityBusiness[] }) {
  return (
    <ul className="city-business-list">
      {businesses.map((business) => (
        <li key={business.id}>
          <strong>{business.name}</strong>
          <span>
            {copy.sectors[business.sector]} ·{' '}
            <span aria-label={copy.sizes[business.size]} title={copy.sizes[business.size]}>
              {'$'.repeat(businessSizes.indexOf(business.size) + 1)}
            </span>
          </span>
          {business.sponsors.map((team) => (
            <Link
              key={team.id}
              className="city-business-sponsor"
              to={'/teams/' + encodeURIComponent(team.id)}
              aria-label={copy.sponsor(team.name)}
              title={copy.sponsor(team.name)}
            >
              <Handshake size={16} aria-hidden="true" />
            </Link>
          ))}
        </li>
      ))}
    </ul>
  );
}
