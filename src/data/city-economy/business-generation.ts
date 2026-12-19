import {
  businessSectors,
  businessSizes,
  type BusinessSector,
  type BusinessSize,
} from '#models/city-economy';
import type { CityTier } from '#models/world-enrichment';
import { pick } from '#helpers/generation/selection';

const industries = ['manufacturing', 'logistics', 'energy'] as const;
const founders = [
  'Aoki',
  'Anand',
  'Bennett',
  'Costa',
  'Diallo',
  'Dubois',
  'Eklund',
  'Ferraro',
  'Han',
  'Hassan',
  'Ibarra',
  'Kallio',
  'Laurent',
  'Mori',
  'Ng',
  'Okafor',
  'Park',
  'Rivera',
  'Rossi',
  'Santos',
  'Silva',
  'Song',
  'Tran',
  'Vega',
];
const places = [
  'Alder Lane',
  'Canal Street',
  'Cedar Hill',
  'Foundry Row',
  'Iron Bridge',
  'Juniper Square',
  'Lantern Court',
  'Market Cross',
  'Northgate',
  'Old Mill',
  'Orchard Road',
  'Quarry End',
  'Riverbend',
  'Station Yard',
  'Union Wharf',
  'West Terrace',
];
const brandStarts = [
  'Amber',
  'Blue',
  'Cedar',
  'Copper',
  'Elm',
  'Ever',
  'Fable',
  'Field',
  'Harbor',
  'Juniper',
  'Lark',
  'North',
  'Pine',
  'Silver',
  'Stone',
  'Willow',
];
const brandEnds = [
  'brook',
  'craft',
  'crest',
  'fold',
  'forge',
  'gate',
  'leaf',
  'light',
  'line',
  'mark',
  'ridge',
  'vale',
  'way',
  'well',
  'wind',
  'wood',
];
const signatures: Record<BusinessSector, readonly [string, string]> = {
  bakery: ['Flour & Hearth', 'Crumb'],
  books: ['Ink & Paper', 'Dog-Ear'],
  clothing: ['Needle & Thread', 'Hemline'],
  cafe: ['Bean & Kettle', 'Daybreak'],
  grocer: ['Root & Vine', 'Basket'],
  hardware: ['Bolt & Beam', 'Toolbox'],
  hotel: ['Key & Lantern', 'The Portico'],
  music: ['Reed & String', 'Soundboard'],
  pharmacy: ['Sage & Clover', 'Apothecary'],
  restaurant: ['Salt & Thyme', 'Supper Table'],
  services: ['Clock & Compass', 'Daywork'],
  sports: ['Bat & Glove', 'Touchline'],
  workshop: ['Anvil & Gear', 'Workbench'],
  manufacturing: ['Steel & Rivet', 'Fabrication'],
  logistics: ['Rail & Road', 'Cartage'],
  energy: ['Spark & Grid', 'Power Systems'],
};
const labels: Record<BusinessSector, readonly [string, string]> = {
  bakery: ['Bakery', 'Bread Co.'],
  books: ['Bookshop', 'Books Co.'],
  clothing: ['Clothing', 'Apparel Co.'],
  cafe: ['Café', 'Coffee Co.'],
  grocer: ['Grocery', 'Food Co.'],
  hardware: ['Hardware', 'Supply Co.'],
  hotel: ['Hotel', 'Hospitality Co.'],
  music: ['Music Shop', 'Music Co.'],
  pharmacy: ['Pharmacy', 'Health Co.'],
  restaurant: ['Restaurant', 'Dining Co.'],
  services: ['Services', 'Service Co.'],
  sports: ['Sports Shop', 'Sporting Goods Co.'],
  workshop: ['Workshop', 'Repair Co.'],
  manufacturing: ['Works', 'Manufacturing Co.'],
  logistics: ['Freight', 'Logistics Co.'],
  energy: ['Energy Works', 'Energy Co.'],
};

const retail = businessSectors.filter((sector) => !industries.some((item) => item === sector));

export function businessProfile(city: string, tier: CityTier, index: number, random: () => number) {
  // Metropolises receive large industrial employers alongside local shops and services.
  const sector =
    tier === 'topLevel' && index < industries.length ? industries[index]! : pick(retail, random);
  const industrial = industries.some((item) => item === sector);
  const size = industrial ? 'large' : pick(businessSizes, random);
  return { sector, size, name: businessName(city, sector, size, random) };
}

function businessName(
  city: string,
  sector: BusinessSector,
  size: BusinessSize,
  random: () => number,
) {
  // Use three draws so new names keep the seeded mix of sectors and sizes.
  const first = random();
  const second = random();
  const founder = pick(founders, () => first);
  const partner = pick(
    founders.filter((name) => name !== founder),
    () => second,
  );
  const place = pick(places, () => first);
  const compound = pick(brandStarts, () => first) + pick(brandEnds, () => second);
  const [label, company] = labels[sector];
  const [signature, short] = signatures[sector];
  const local = city.slice(0, 72).trimEnd();
  const independent = [
    `${founder}’s ${label}`,
    `${founder} & ${partner}`,
    `${place} ${label}`,
    `${signature}`,
    `${compound} ${label}`,
    `${short} on ${place}`,
    `${local} ${label} Collective`,
    `The ${place} ${label}`,
    `${label} by ${founder}`,
  ];
  const companyNames = [
    `${founder} & ${partner} ${company}`,
    `${compound} ${company}`,
    `${place} ${company}`,
    `${local} ${company}`,
    `${founder} ${company}`,
    `${compound} ${short}`,
    `${signature} ${company}`,
    `${local} ${compound} ${company}`,
  ];
  return pick(size === 'large' ? companyNames : independent, random);
}

export function availableBusinessName(base: string, names: ReadonlySet<string>) {
  let name = base;
  for (let suffix = 2; names.has(name); suffix++) name = base + ' ' + suffix;
  return name;
}
