import { quirkCopy } from '#copy/en/quirks';
import { useCallback } from 'react';
import { Link, useParams } from 'react-router';
import { readManager } from '#api/league';
import { leaguePath } from '#api/league-path';
import { ProfileBio } from '#components/layout/profile-bio';
import { leagueCopy } from '#copy/en/league';
import { PageHeader, PageLayout } from '#components/layout/page';
import { ReadError } from '#components/league/read-error';
import { PlayerPortrait } from '#components/portraits/player-portrait';
import { managerCopy as copy } from '#copy/en/manager';
import { usePollingRead } from '#hooks/use-polling-read';
import type { ManagerProfile, ManagerRecord } from '#models/league/manager';
import '#styles/league.css';

const fields = [
  'games',
  'wins',
  'losses',
  'openingChanges',
  'tacticalMoves',
  'substitutions',
  'mandatoryChanges',
] as const;
const phases = ['regular', 'postseason'] as const;

export function ManagerPage() {
  const { id = '' } = useParams();
  const read = useCallback((signal: AbortSignal) => readManager(id, signal), [id]);
  const { result, retry } = usePollingRead(read, 5000, true);
  return (
    <PageLayout className="league-page">
      {result.status === 'loading' && <p role="status">{copy.loading}</p>}
      {result.status === 'error' && <ReadError message={copy.failed} retry={retry} />}
      {result.status === 'ready' &&
        (result.value ? <ManagerContent manager={result.value} /> : <h1>{copy.missing}</h1>)}
    </PageLayout>
  );
}

function ManagerContent({ manager }: { manager: ManagerProfile }) {
  return (
    <>
      <PageHeader>
        <h1>{manager.name}</h1>
        <div className="portrait-identity player-profile-portrait">
          <PlayerPortrait recipe={manager.portrait} ageLines={manager.ageLines} />
          <ProfileBio
            label={copy.bio}
            affiliation={
              manager.team && manager.league
                ? [
                    [
                      leagueCopy.biography.team,
                      <Link
                        to={leaguePath(
                          manager.league.id,
                          `/teams/${encodeURIComponent(manager.team.id)}`,
                        )}
                      >
                        {manager.team.name}
                      </Link>,
                    ],
                    [
                      leagueCopy.biography.league,
                      <Link to={leaguePath(manager.league.id)}>{manager.league.name}</Link>,
                    ],
                  ]
                : [[leagueCopy.biography.team, copy.unassigned]]
            }
            fields={[[copy.position, copy.role]]}
          />
        </div>
      </PageHeader>
      <div className="league-sections">
        <section className="league-panel">
          <h2 className="league-section-title">{quirkCopy.label}</h2>
          <ul className="quirk-badges">
            {manager.quirks?.map(({ key }) => (
              <li key={key}>{quirkCopy.manager[key]}</li>
            ))}
          </ul>
        </section>
        {manager.assignments.length ? (
          <ManagerRecords assignments={manager.assignments} />
        ) : (
          <section className="league-panel">
            <p>{copy.noAssignments}</p>
          </section>
        )}
      </div>
    </>
  );
}

function ManagerRecords({ assignments }: { assignments: ManagerProfile['assignments'] }) {
  return (
    <div className="league-sections">
      <section className="league-panel">
        <h2 className="league-section-title">{copy.career}</h2>
        <RecordTable headings={[copy.phase]}>
          {phases.map((phase) => (
            <tr key={phase}>
              <th scope="row">{copy[phase]}</th>
              {fields.map((field) => (
                <td key={field}>
                  {assignments.reduce((sum, record) => sum + record[phase][field], 0)}
                </td>
              ))}
            </tr>
          ))}
        </RecordTable>
        <p>{copy.recordsSinceTracking}</p>
      </section>
      <section className="league-panel">
        <h2 className="league-section-title">{copy.assignments}</h2>
        <RecordTable headings={[copy.season, copy.club, copy.phase]}>
          {assignments.flatMap(({ clubId, clubName, leagueId, season, ...records }) =>
            phases.map((phase) => (
              <tr key={`${leagueId}/${season}/${clubId}/${phase}`}>
                <th scope="row">{season}</th>
                <td>
                  <Link
                    to={leaguePath(
                      leagueId,
                      `/teams/${encodeURIComponent(clubId)}?season=${season}`,
                    )}
                  >
                    {clubName}
                  </Link>
                </td>
                <td>{copy[phase]}</td>
                <RecordCells record={records[phase]} />
              </tr>
            )),
          )}
        </RecordTable>
      </section>
    </div>
  );
}

function RecordCells({ record }: { record: ManagerRecord }) {
  return fields.map((field) => <td key={field}>{record[field]}</td>);
}

function RecordTable({
  headings,
  children,
}: {
  headings: readonly string[];
  children: React.ReactNode;
}) {
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            {[...headings, ...fields.map((field) => copy[field])].map((title) => (
              <th key={title} scope="col">
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
