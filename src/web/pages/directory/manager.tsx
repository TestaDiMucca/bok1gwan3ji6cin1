import { quirkCopy } from '#copy/en/quirks';
import { useCallback } from 'react';
import { Link, useParams } from 'react-router';
import { playerCopy } from '#copy/en/players';
import { readManager } from '#api/league';
import { leaguePath, teamPath } from '#api/league-path';
import { ProfileBio } from '#components/layout/profile-bio';
import { leagueCopy } from '#copy/en/league';
import { PageHeader, PageLayout } from '#components/layout/page';
import { ReadError } from '#components/league/read-error';
import { DeferredPortrait as PlayerPortrait } from '#components/portraits/deferred-portrait';
import { managerCopy as copy } from '#copy/en/manager';
import { usePollingRead } from '#hooks/use-polling-read';
import {
  managerTraitKeys,
  neutralManagerTraits,
  type ManagerProfile,
  type ManagerRecord,
} from '#models/league/manager';
import { TraitChart } from '#components/league/trait-chart';
import '#styles/league.css';
import { LoadingStatus } from '#components/ui/loading-status';
import { EntityAdminTitle } from '#components/management/entity-admin-menu';

const fields = [
  'games',
  'wins',
  'losses',
  'winningPercentage',
  'lineupChanges',
  'rotationChanges',
  'tacticalMoves',
  'mandatoryChanges',
] as const;
const phases = ['regular', 'postseason'] as const;

export function ManagerPage() {
  const { id = '' } = useParams();
  const read = useCallback((signal: AbortSignal) => readManager(id, signal), [id]);
  const { result, retry } = usePollingRead(read, 5000, true);
  return (
    <PageLayout className="league-page">
      {result.status === 'loading' && <LoadingStatus>{copy.loading}</LoadingStatus>}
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
        <EntityAdminTitle
          editTo={`/manage/managers/${encodeURIComponent(manager.id)}`}
          entity={manager.name}
        >
          <h1>{manager.name}</h1>
        </EntityAdminTitle>
        <div className="portrait-identity player-profile-portrait">
          <PlayerPortrait recipe={manager.portrait} ageLines={manager.ageLines} />
          <ProfileBio
            label={copy.bio}
            affiliation={
              manager.team && manager.league
                ? [
                    [
                      leagueCopy.biography.team,
                      <Link to={teamPath(manager.team, manager.league.id)}>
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
        {manager.sourcePlayer && (
          <section className="league-panel">
            <h2>{playerCopy.sourcePlayer}</h2>
            <Link to={`/player/${encodeURIComponent(manager.sourcePlayer.id)}`}>
              {manager.sourcePlayer.name}
            </Link>
          </section>
        )}
        <section className="league-panel">
          <h2 className="league-section-title">{quirkCopy.label}</h2>
          <ul className="quirk-badges">
            {manager.quirks?.map(({ key }) => (
              <li key={key}>{quirkCopy.manager[key]}</li>
            ))}
          </ul>
        </section>
        <section className="league-panel" aria-labelledby="manager-traits-heading">
          <h2 className="league-section-title" id="manager-traits-heading">
            {copy.traits}
          </h2>
          <div className="scouting-report manager-traits-report">
            <TraitChart
              axes={managerTraitKeys.map((key) => ({
                key,
                label: copy.traitLabels[key],
                rating: (manager.traits ?? neutralManagerTraits)[key],
              }))}
              label={copy.traitScale}
            />
          </div>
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
                <td key={field}>{careerValue(assignments, phase, field)}</td>
              ))}
            </tr>
          ))}
        </RecordTable>
      </section>
      <section className="league-panel">
        <h2 className="league-section-title">{copy.assignments}</h2>
        <RecordTable headings={[copy.season, copy.club, copy.phase]}>
          {assignments.flatMap(({ clubId, clubName, leagueId, season, ...records }) =>
            phases.map((phase) => (
              <tr key={`${leagueId}/${season}/${clubId}/${phase}`}>
                <th scope="row">{season}</th>
                <td>
                  <Link to={teamPath({ id: clubId, seasonNumber: season }, leagueId)}>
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
  return fields.map((field) => <td key={field}>{recordValue(record, field)}</td>);
}

function careerValue(
  assignments: ManagerProfile['assignments'],
  phase: (typeof phases)[number],
  field: (typeof fields)[number],
) {
  const records = assignments.map((assignment) => assignment[phase]);
  const available = records.filter((record) => record.available !== false);
  if (!available.length) return '–';
  if (field === 'winningPercentage') {
    const wins = available.reduce((sum, record) => sum + record.wins, 0);
    const losses = available.reduce((sum, record) => sum + record.losses, 0);
    return formatWinningPercentage(wins, losses);
  }
  return available.reduce((sum, record) => sum + record[field], 0);
}

function recordValue(record: ManagerRecord, field: (typeof fields)[number]) {
  if (record.available === false) return '–';
  if (field === 'winningPercentage') return formatWinningPercentage(record.wins, record.losses);
  return record[field];
}

function formatWinningPercentage(wins: number, losses: number) {
  const decisions = wins + losses;
  return decisions ? (wins / decisions).toFixed(3).replace(/^0/, '') : '–';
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
