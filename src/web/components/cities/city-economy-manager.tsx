import { EditorSection } from '#components/management/editors/editor-section';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';
import { FormPanel, SaveStatus, ReadStatus } from '#components/management/forms';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import { cityEconomyCopy as copy } from '#copy/en/city-economy';
import { AccordionGroup, AccordionSection } from '#components/ui/accordion';
import { CityBusinessRegenerateButton } from './city-regenerate.tsx';
import {
  businessSectors,
  businessSizes,
  type CityBusiness,
  type ManagedCityEconomy,
} from '#models/city-economy';

type CityOption = { id: string; name: string };

export function CityEconomyManager({ cityId }: { cityId: string }) {
  const path = '/api/manage/world/cities/' + encodeURIComponent(cityId) + '/economy';
  const read = useManagementRead<ManagedCityEconomy & { cities: CityOption[] }>(path);
  if (!read.data) return <ReadStatus error={read.error} retry={read.refresh} />;
  const { businesses, clubs, cities } = read.data;
  return (
    <section className="league-panel city-park-manager">
      <h2>{copy.title}</h2>
      <CityBusinessRegenerateButton cityId={cityId} refresh={read.refresh} />
      <AccordionGroup>
        <AccordionSection title={`${copy.businesses} (${businesses.length})`}>
          {businesses.map((business) => (
            <EditorSection
              key={business.id}
              title={business.name}
              summary={
                <p>
                  {copy.sectors[business.sector]} · {copy.sizes[business.size]} ·{' '}
                  {copy.statuses[business.status]}
                </p>
              }
            >
              <BusinessEditor
                key={business.revision}
                business={business}
                cities={cities}
                path={path}
                refresh={read.refresh}
              />
            </EditorSection>
          ))}
        </AccordionSection>
      </AccordionGroup>
      <EditorSection title={copy.addBusiness} action={copy.addBusiness} inline>
        <BusinessEditor cityId={cityId} cities={cities} path={path} refresh={read.refresh} />
      </EditorSection>
      {clubs.length > 0 && (
        <>
          <h3>{copy.sponsorships}</h3>
          {clubs.map((club) => (
            <EditorSection
              key={club.id}
              title={club.name}
              summary={
                <p>
                  {copy.season} {club.ordinal}
                </p>
              }
            >
              <DealEditor
                key={club.ordinal + ':' + JSON.stringify(club.override)}
                club={club}
                businesses={businesses}
                path={path}
                refresh={read.refresh}
              />
            </EditorSection>
          ))}
        </>
      )}
    </section>
  );
}

function BusinessEditor({
  business,
  cityId,
  cities,
  path,
  refresh,
}: {
  business?: CityBusiness;
  cityId?: string;
  cities: CityOption[];
  path: string;
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const editor = useEditorNavigation();
  async function save(data: FormData) {
    const file = data.get('banner');
    const banner =
      file instanceof File && file.size
        ? await file.text()
        : data.has('removeBanner')
          ? null
          : undefined;
    const result = await form.write(
      path + '/businesses' + (business ? '/' + encodeURIComponent(business.id) : ''),
      business ? 'PUT' : 'POST',
      {
        name: data.get('name'),
        sector: data.get('sector'),
        size: data.get('size'),
        cityId: data.get('cityId') ?? cityId,
        status: data.get('status'),
        revision: business?.revision,
        banner,
      },
    );
    if (result.ok) {
      editor?.saved();
      refresh();
    }
  }
  return (
    <FormPanel
      submit={(data) => void save(data)}
      pending={form.pending}
      status={<SaveStatus {...form} />}
    >
      <label>
        {copy.name}
        <input name="name" defaultValue={business?.name} required maxLength={120} />
      </label>
      <label>
        {copy.sector}
        <select name="sector" defaultValue={business?.sector ?? 'cafe'}>
          {businessSectors.map((sector) => (
            <option key={sector} value={sector}>
              {copy.sectors[sector]}
            </option>
          ))}
        </select>
      </label>
      <label>
        {copy.size}
        <select name="size" defaultValue={business?.size ?? 'small'}>
          {businessSizes.map((size) => (
            <option key={size} value={size}>
              {copy.sizes[size]}
            </option>
          ))}
        </select>
      </label>
      {business && (
        <label>
          {copy.city}
          <select name="cityId" defaultValue={business.cityId}>
            {cities.map((city) => (
              <option key={city.id} value={city.id}>
                {city.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        {copy.status}
        <select name="status" defaultValue={business?.status ?? 'active'}>
          {Object.entries(copy.statuses).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        {copy.banner}
        <input name="banner" type="file" accept=".svg,image/svg+xml" />
      </label>
      {business?.banner && (
        <label>
          <input type="checkbox" name="removeBanner" />
          {copy.removeBanner}
        </label>
      )}
    </FormPanel>
  );
}

function DealEditor({
  club,
  businesses,
  path,
  refresh,
}: {
  club: ManagedCityEconomy['clubs'][number];
  businesses: readonly CityBusiness[];
  path: string;
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const editor = useEditorNavigation();
  const endpoint = path + '/clubs/' + encodeURIComponent(club.id);
  async function save(data: FormData) {
    const businessId = String(data.get('business') ?? '');
    if (businessId === 'automatic') {
      await clear();
      return;
    }
    const result = await form.write(endpoint, 'PUT', {
      ordinal: club.ordinal,
      businessId: businessId || null,
      amount: businessId ? Number(data.get('amount')) : 0,
    });
    if (result.ok) {
      editor?.saved();
      refresh();
    }
  }
  async function clear() {
    const result = await form.write(endpoint + '/' + club.ordinal, 'DELETE', {});
    if (result.ok) {
      editor?.saved();
      refresh();
    }
  }
  return (
    <>
      {club.overrideConflict && <p role="alert">{copy.overrideConflict}</p>}
      <FormPanel
        submit={(data) => void save(data)}
        pending={form.pending}
        status={<SaveStatus {...form} />}
      >
        <label>
          {copy.business}
          <select
            name="business"
            defaultValue={club.override ? (club.override.businessId ?? '') : 'automatic'}
          >
            <option value="automatic">{copy.automaticDeals}</option>
            <option value="">{copy.block}</option>
            {businesses
              .filter((business) => business.status === 'active')
              .map((business) => (
                <option key={business.id} value={business.id}>
                  {business.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          {copy.amount}
          <input
            name="amount"
            type="number"
            min="0"
            step="1"
            defaultValue={club.override?.amount ?? 0}
            required
          />
        </label>
      </FormPanel>
      {club.deals.length > 0 && (
        <section>
          <h3>{copy.frozen}</h3>
          <ul>
            {club.deals.map((deal) => (
              <li key={deal.businessId}>
                {businesses.find((business) => business.id === deal.businessId)?.name ??
                  deal.businessId}{' '}
                · {deal.amount}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
