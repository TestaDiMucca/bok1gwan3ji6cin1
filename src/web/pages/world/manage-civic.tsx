import {
  civicDirectoryPath,
  civicFigurePath,
  CharacterManagementNavigation,
} from '#components/management/character-navigation';
import { CharacterCard } from '#components/management/character-card';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ManagementPage, ReadStatus } from '#components/management/forms';
import { EditorSection } from '#components/management/editors/editor-section';
import { Notify } from '#components/ui/notify';
import { CivicEditor } from '#components/civic/civic-editor';
import { CivicPortrait } from '#components/civic/civic-portrait';
import { managementCopy } from '#copy/en/management';
import { civicCopy as copy } from '#copy/en/civic';
import { useManagementRead } from '#hooks/use-management';
import type { CivicCity, CivicDirectory, CivicFigure, CivicVisitPage } from '#models/world/civic';
import { generatePortrait } from '#data/portraits/catalog';
import { nonPlayerCatalogs } from '../../assets/portraits/catalog.ts';
import '#styles/civic.css';

const path = '/api/manage/world/civic';
const characterTrail = [{ href: '/manage/characters', label: managementCopy.characters }];

export function ManageCivicPage() {
  const read = useManagementRead<CivicDirectory>(path, true);
  const [query] = useSearchParams();
  const id = query.get('figure');
  const selected = read.data?.figures.find((figure) => figure.id === id);
  return (
    <ManagementPage
      title={selected?.name ?? copy.title}
      trail={
        id ? [...characterTrail, { href: civicDirectoryPath, label: copy.title }] : characterTrail
      }
    >
      <CharacterManagementNavigation active="civic" />
      {read.data && read.error && <ReadStatus error={read.error} retry={read.refresh} />}
      {!read.data ? (
        <ReadStatus error={read.error} retry={read.refresh} />
      ) : id ? (
        selected ? (
          <FigureDetails
            key={id}
            figure={selected}
            directory={read.data}
            refresh={read.refresh}
            disabled={read.refreshing || Boolean(read.error)}
          />
        ) : (
          <p>{copy.missing}</p>
        )
      ) : (
        <>
          {read.data.cities.length > 0 && (
            <CreateCivicFigure directory={read.data} refresh={read.refresh} />
          )}
          <CivicList figures={read.data.figures} />
        </>
      )}
    </ManagementPage>
  );
}

function CreateCivicFigure({
  directory,
  refresh,
}: {
  directory: CivicDirectory;
  refresh: () => void;
}) {
  const [figure] = useState<CivicFigure>(() => ({
    id: '',
    name: '',
    gender: 'M',
    hometown: directory.cities[0],
    currentCity: directory.cities[0],
    arrival: '',
    interests: [],
    favorites: [],
    influence: 50,
    revision: 0,
    portrait: {
      ...generatePortrait(nonPlayerCatalogs.m, Math.random),
      pool: 'm',
      jersey: 'shirt',
      outfitAccessory: 'none',
    },
  }));
  return (
    <EditorSection title={copy.create} action={copy.create}>
      <CivicEditor
        figure={figure}
        cities={directory.cities}
        interests={directory.interests}
        creating
        saved={refresh}
      />
    </EditorSection>
  );
}

function CivicList({ figures }: { figures: readonly CivicFigure[] }) {
  return (
    <section className="league-panel">
      {figures.length ? (
        <ul className="player-card-grid">
          {figures.map(({ id, name, hometown, portrait, gender }) => (
            <li key={id}>
              <CharacterCard
                name={name}
                portrait={<CivicPortrait recipe={portrait} gender={gender} />}
                detail={hometown.name}
                to={civicFigurePath(id)}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p>{copy.empty}</p>
      )}
    </section>
  );
}

function FigureDetails({
  figure,
  directory,
  refresh,
  disabled,
}: {
  figure: CivicFigure;
  directory: CivicDirectory;
  refresh: () => void;
  disabled: boolean;
}) {
  const [updated, setUpdated] = useState<CivicFigure>();
  const current = updated && updated.revision > figure.revision ? updated : figure;
  const names = new Map(directory.interests.map(({ id, name }) => [id, name]));
  return (
    <>
      <Notify key={updated?.revision} message={updated ? managementCopy.saved : undefined} />
      <EditorSection
        title={copy.profile}
        disabled={disabled}
        summary={
          <div className="civic-profile">
            <CivicPortrait
              recipe={current.portrait}
              gender={current.gender}
              label={copy.portrait}
            />
            <dl>
              <div>
                <dt>{copy.influence}</dt>
                <dd>{current.influence}</dd>
              </div>
              <div>
                <dt>{copy.gender}</dt>
                <dd>{copy.genders[current.gender]}</dd>
              </div>
              <div>
                <dt>{copy.hometown}</dt>
                <dd>
                  <CityLink city={current.hometown} />
                </dd>
              </div>
              <div>
                <dt>{copy.currentCity}</dt>
                <dd>
                  <CityLink city={current.currentCity} />
                </dd>
              </div>
              <div>
                <dt>{copy.profileInterests}</dt>
                <dd>
                  {current.interests.map((id) => names.get(id) ?? id).join(', ') ||
                    copy.noInterests}
                </dd>
              </div>
            </dl>
          </div>
        }
      >
        <CivicEditor
          figure={current}
          cities={directory.cities}
          interests={directory.interests}
          saved={(record) => {
            setUpdated(record);
            refresh();
          }}
        />
      </EditorSection>
      <VisitHistory id={figure.id} />
    </>
  );
}

function CityLink({ city }: { city: CivicCity }) {
  return <Link to={`/cities/${encodeURIComponent(city.id)}`}>{city.name}</Link>;
}

function VisitHistory({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  const read = useManagementRead<CivicVisitPage>(
    `${path}/${encodeURIComponent(id)}/visits?page=${page}`,
  );
  return (
    <section className="league-panel management-panel">
      <h2>{copy.history}</h2>
      {read.data ? (
        <div className="table-scroll">
          <table className="civic-visit-history">
            <thead>
              <tr>
                <th scope="col">{copy.city}</th>
                <th scope="col">{copy.arrival}</th>
                <th scope="col">{copy.departure}</th>
              </tr>
            </thead>
            <tbody>
              {read.data.visits.map(({ city, arrival, departure }) => (
                <tr key={arrival}>
                  <td>
                    <CityLink city={city} />
                  </td>
                  <td>{arrival}</td>
                  <td>{departure ?? copy.current}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ReadStatus error={read.error} retry={read.refresh} />
      )}
      {(page > 1 || read.data?.hasNext) && (
        <div className="management-actions">
          <button
            type="button"
            disabled={page <= 1 || read.refreshing}
            onClick={() => setPage(page - 1)}
          >
            {copy.previous}
          </button>
          <button
            type="button"
            disabled={!read.data?.hasNext || read.refreshing}
            onClick={() => setPage(page + 1)}
          >
            {copy.next}
          </button>
        </div>
      )}
    </section>
  );
}
