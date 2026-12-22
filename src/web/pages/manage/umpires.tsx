import { useSearchParams, useParams } from 'react-router';
import { CharacterManagementNavigation } from '#components/management/character-navigation';
import { CharacterCard } from '#components/management/character-card';
import { EditorSection } from '#components/management/editors/editor-section';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';
import { FormPanel, ManagementPage, ReadStatus, SaveStatus } from '#components/management/forms';
import {
  UmpireAssignments,
  type ManagedUmpireLeague,
} from '#components/management/umpire-assignments';
import { DeferredPortrait } from '#components/portraits/deferred-portrait';
import { FilterBar, SelectField } from '#components/ui/controls';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import { useFormChanges } from '#hooks/use-form-changes';
import { umpireCopy as copy } from '#copy/en/umpires';
import { managementCopy } from '#copy/en/management';

type ManagedUmpire = ManagedUmpireLeague['crews'][number] & {
  leagueId: string;
  leagueName: string;
};

export function ManageUmpiresPage() {
  const read = useManagementRead<ManagedUmpireLeague[]>('/api/manage/umpires', true);
  const [params, setParams] = useSearchParams();
  const league = read.data?.find(({ id }) => id === params.get('league')) ?? read.data?.[0];
  return (
    <ManagementPage title={copy.umpires}>
      <CharacterManagementNavigation active="umpires" />
      {read.data && read.error && <ReadStatus error={read.error} retry={read.refresh} />}
      {read.data ? (
        <>
          <FilterBar>
            <SelectField
              label={copy.league}
              value={league?.id ?? ''}
              onChange={(event) => setParams({ league: event.target.value }, { replace: true })}
            >
              {read.data.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </SelectField>
          </FilterBar>
          {league ? (
            <>
              <section className="league-panel management-panel">
                <h2>{copy.umpires}</h2>
                <ul className="player-card-grid">
                  {league.crews.map((crew) => (
                    <li key={crew.id}>
                      <CharacterCard
                        name={crew.chief}
                        portrait={<UmpirePortrait crew={crew} />}
                        detail={
                          crew.postseason.score === null
                            ? league.name
                            : `${league.name} · ${copy.score} ${(crew.postseason.score * 100).toFixed(1)}%`
                        }
                        to={`/manage/characters/umpires/${encodeURIComponent(crew.id)}`}
                      />
                    </li>
                  ))}
                </ul>
                {!league.crews.length && <p>{copy.empty}</p>}
              </section>
              <UmpireAssignments key={league.id} league={league} refresh={read.refresh} />
            </>
          ) : (
            <section className="league-panel">
              <p>{copy.empty}</p>
            </section>
          )}
        </>
      ) : (
        <ReadStatus error={read.error} retry={read.refresh} />
      )}
    </ManagementPage>
  );
}

function UmpirePortrait({ crew }: { crew: ManagedUmpireLeague['crews'][number] }) {
  return (
    <DeferredPortrait
      recipe={crew.portrait}
      civilian={{ extended: true, body: 'civic/clothes/umpire.svg' }}
    />
  );
}

export function ManageUmpirePage() {
  const { id = '' } = useParams();
  const path = '/api/manage/umpires/crews/' + encodeURIComponent(id);
  const read = useManagementRead<ManagedUmpire>(path);
  const crew = read.data;
  return (
    <ManagementPage
      title={crew?.chief ?? copy.umpire}
      trail={[
        {
          href:
            '/manage/characters/umpires' +
            (crew ? '?league=' + encodeURIComponent(crew.leagueId) : ''),
          label: copy.umpires,
        },
      ]}
    >
      <CharacterManagementNavigation active="umpires" />
      {crew ? (
        <>
          <EditorSection
            title={copy.umpire}
            summary={<p className="management-subtext">{crew.leagueName}</p>}
          >
            <UmpireForm
              key={id + '/' + crew.revision}
              crew={crew}
              path={path}
              refresh={read.refresh}
            />
          </EditorSection>
          <section className="league-panel management-panel">
            <h2>{copy.scorecards}</h2>
            <dl className="player-bio player-bio-compact">
              {(
                [
                  ['regular', copy.regular],
                  ['postseason', copy.postseason],
                ] as const
              ).map(([key, label]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>
                    {crew[key].score === null ? '—' : (crew[key].score * 100).toFixed(1) + '%'}
                    <span className="management-subtext">
                      {copy.weight} · {crew[key].weight.toFixed(2)}
                    </span>
                    <span className="management-subtext">
                      {copy.pitches} · {crew[key].comparablePitches}
                    </span>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        </>
      ) : (
        <ReadStatus error={read.error} retry={read.refresh} />
      )}
    </ManagementPage>
  );
}

function UmpireForm({
  crew,
  path,
  refresh,
}: {
  crew: ManagedUmpire;
  path: string;
  refresh: () => void;
}) {
  const write = useManagementWrite();
  const changes = useFormChanges();
  const editor = useEditorNavigation();
  const mark = () => changes.mark('umpire', true);
  return (
    <FormPanel
      change={mark}
      pending={write.pending}
      status={<SaveStatus error={write.error} saved={write.saved} />}
      submit={async (data) => {
        const result = await write.write(path, 'PUT', {
          chief: data.get('chief'),
          revision: crew.revision,
        });
        if (result.ok) {
          changes.mark('umpire', false);
          refresh();
          editor?.saved();
        }
      }}
    >
      <label>
        {managementCopy.name}
        <input name="chief" defaultValue={crew.chief} maxLength={100} required />
      </label>
      <fieldset className="management-wide portrait-editor">
        <legend>{copy.portrait}</legend>
        <div className="portrait-stage">
          <UmpirePortrait crew={crew} />
        </div>
      </fieldset>
    </FormPanel>
  );
}
