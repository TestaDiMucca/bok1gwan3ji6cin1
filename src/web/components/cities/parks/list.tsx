import { Link } from 'react-router';
import type { WorldPark } from '#models/park';
import { cityCopy as copy } from '#copy/en/cities';

export function CityParkList({
  parks,
  linkTo,
}: {
  parks: readonly WorldPark[];
  linkTo: (park: WorldPark) => string;
}) {
  if (!parks.length) return <p>{copy.noParks}</p>;
  return (
    <ul className="city-detail-cards city-park-list">
      {parks.map((park) => (
        <li key={park.id}>
          <Link to={linkTo(park)}>{park.name}</Link>
          <span>{copy.parkCapacityDetail(park.capacity)}</span>
          <span>{copy.parkTierDetail(copy.parkTiers[park.tier])}</span>
          <span>
            {copy.parkWallsDetail(
              park.wallDistances.leftField,
              park.wallDistances.centerField,
              park.wallDistances.rightField,
            )}
          </span>
          {park.quirks.length > 0 && (
            <ul aria-label={copy.parkQuirks}>
              {park.quirks.map(({ key }) => (
                <li key={key}>{copy.parkQuirkNames[key]}</li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}
