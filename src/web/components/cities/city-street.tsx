import { Fragment } from 'react';
import { CitySkyline } from './city-skyline.tsx';
import { cityEconomyPolicy } from '#data/city-economy/policy';
import { pick, randomFor, randomInteger } from '#helpers/generation/selection';
import { cityEconomyCopy as copy } from '#copy/en/city-economy';
import { businessSizes, type CityEconomy } from '#models/city-economy';
import type { CityLightPeriod } from '#data/city-economy/lighting';
import type { CityTier } from '#models/world-enrichment';
import { StoreMass, StreetDepth, StreetGap, streetStyle } from './street/architecture.tsx';
import { StoreDetail, StoreDoor, StoreSign, StoreWindow } from './street/storefront-layers.tsx';

type StreetShop = Pick<
  CityEconomy['businesses'][number],
  'id' | 'name' | 'size' | 'sector' | 'banner'
> & {
  vacant?: boolean;
};
type StreetData = Pick<CityEconomy, 'businesses'> & {
  city: Pick<CityEconomy['city'], 'id' | 'tier' | 'skyline'>;
};

// Fill short streets at their edges. The ground coordinate aligns the buildings and sidewalk.
const minimumStreetBuildings = 5;
const ground = 358;
// Raise the ground behind storefronts to overlap the bases of the distant buildings.
const backlot = ground - 24;
const masonry = ['#a26050', '#c3a786', '#8a7863', '#b77a62', '#e4cdaf', '#8a6963'];
const painted = ['#7c916b', '#517988', '#ab6951', '#657d76', '#a58aa0', '#bb905b', '#bcbcc1'];
const commercial = ['#466b7a', '#668c98', '#899b9b', '#a29a82', '#6b748a', '#b3826c'];
const factory = ['#7e8285', '#946654', '#a08575', '#706d7b'];

function frontage(data: StreetData) {
  const style = streetStyle(data.city.tier);
  const businesses: StreetShop[] = [...data.businesses]
    .sort(
      (a, b) =>
        businessSizes.indexOf(b.size) - businessSizes.indexOf(a.size) || a.id.localeCompare(b.id),
    )
    .slice(0, cityEconomyPolicy.streetLimit);
  const vacantCount = Math.max(0, minimumStreetBuildings - businesses.length);
  const vacant: StreetShop[] = Array.from({ length: vacantCount }, (_, index) => ({
    id: data.city.id + '/vacant/' + index,
    name: copy.vacant,
    size: 'medium',
    sector: 'services',
    banner: null,
    vacant: true,
  }));
  const split = Math.floor(vacantCount / 2);
  let width = style.gap;
  const shops = [...vacant.slice(0, split), ...businesses, ...vacant.slice(split)].map((shop) => {
    const shopWidth = style.widths[businessSizes.indexOf(shop.size)];
    const x = width;
    width += shopWidth + style.gap;
    return { shop, width: shopWidth, x };
  });
  return { shops, width, gap: style.gap };
}

export function CityStreet({ data, lighting }: { data: StreetData; lighting: CityLightPeriod }) {
  const { id, tier, skyline } = data.city;
  const { gap, shops, width } = frontage(data);
  const lit = lighting === 'night' || lighting === 'evening';
  return (
    <div className="city-street" data-tier={tier} role="region" aria-label={copy.street}>
      <div className="city-street-scene">
        <CitySkyline cityId={id} tier={tier} skyline={skyline} lighting={lighting} />
        <svg
          className="city-storefronts"
          viewBox={`0 0 ${width} 394`}
          style={{ maxWidth: width }}
          preserveAspectRatio="xMidYMax meet"
          role="img"
          aria-label={copy.street}
        >
          <StreetDepth id={id} tier={tier} width={width} ground={ground} lighting={lighting} />
          <rect
            x={-width}
            y={backlot}
            width={width * 3}
            height={ground - backlot + 1}
            fill={lit ? '#535960' : '#9ca29a'}
          />
          {shops.map(({ shop, width, x }) => (
            <Fragment key={shop.id}>
              <StreetGap
                x={x - gap}
                width={gap}
                ground={ground}
                tier={tier}
                id={shop.id}
                lit={lit}
              />
              <Storefront shop={shop} x={x} width={width} tier={tier} lighting={lighting} />
            </Fragment>
          ))}
          <rect
            x={-width}
            y={ground}
            width={width * 3}
            height="8"
            fill={lit ? '#63656e' : '#c5b8a8'}
          />
          <rect
            x={-width}
            y={366}
            width={width * 3}
            height="28"
            fill={lit ? '#373944' : '#626568'}
          />
          {tier !== 'hometownOnly' && (
            <path
              d={`M${-width} 383 H${width * 2}`}
              stroke="#d8c586"
              strokeWidth="2"
              strokeDasharray="18 15"
            />
          )}
        </svg>
      </div>
    </div>
  );
}

function Storefront({
  shop,
  x,
  width,
  tier,
  lighting,
}: {
  shop: StreetShop;
  x: number;
  width: number;
  tier: CityTier;
  lighting: CityLightPeriod;
}) {
  const lit = !shop.vacant && (lighting === 'evening' || lighting === 'night');
  const random = randomFor(41287, shop.id + '/storefront');
  const industrial = ['manufacturing', 'logistics', 'energy', 'workshop'].includes(shop.sector);
  const urban = tier === 'topLevel';
  const paint = pick(
    industrial ? factory : urban ? commercial : random() < 0.55 ? masonry : painted,
    random,
  );
  const variant = randomInteger(random, 0, 3);
  const upper = pick(streetStyle(tier).upper, random);
  const glass = lit ? '#ffd58c' : '#9ebbc4';
  const rise = upper + 25;
  const height = ((200 + rise) * width) / 180;
  return (
    <svg
      x={x}
      y={ground - height}
      width={width}
      height={height}
      viewBox={`0 ${-rise} 180 ${200 + rise}`}
      preserveAspectRatio="xMidYMax meet"
      data-storefront={shop.id}
      data-window-glow={lit && lighting === 'night' ? true : undefined}
    >
      <title>{shop.name}</title>
      <StoreMass variant={variant} tier={tier} upper={upper} paint={paint} glass={glass} />
      <StoreWindow variant={industrial ? 2 : randomInteger(random, 0, 2)} lit={lit} />
      <StoreDoor variant={randomInteger(random, 0, 2)} lit={lit} />
      <StoreSign
        variant={industrial ? 0 : randomInteger(random, 0, 2)}
        name={shop.name}
        banner={shop.banner}
      />
      <StoreDetail
        variant={
          ['cafe', 'restaurant', 'bakery'].includes(shop.sector) ? 0 : randomInteger(random, 0, 2)
        }
      />
    </svg>
  );
}
