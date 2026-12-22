import { PlayerVisuals } from '#components/statistics/player-visuals';
import { EcosystemIcon } from '#components/league/ecosystem-icon';
import { PollingNotice } from '#components/league/polling-notice';
import { useCallback, useEffect, useRef, useState } from 'react';
import { HonorsSection } from '#components/coaching/honors';
import { DisciplineHistory } from '#components/league/discipline-history';
import {
  PlayerDisciplineBadge,
  PlayerDisciplineProvider,
} from '#components/league/discipline-badge';
import { playerDisplayName } from '#helpers/player-display-name';
import { Link, useLocation, useParams } from 'react-router';
import { readPlayerContracts, readPlayerModifiers, readWorldPlayer } from '#api/players';
import { PageHeader, PageLayout } from '#components/layout/page';
import { Breadcrumb } from '#components/navigation/breadcrumb';
import { ReadError } from '#components/league/read-error';
import { AccordionGroup, AccordionSection } from '#components/ui/accordion';
import { TransactionDate, TransactionBadge } from '#components/league/transaction-date';
import { PlayerCareer } from '#components/league/player/player-career';
import {
  PlayerBio,
  PlayerProfileBio,
  PlayerQuirks,
  ScoutingReport,
} from '#components/league/player/player-profile';
import { PortraitAppearance } from '#components/portraits/appearance';
import { TeamIdentity } from '#components/players/team-identity';
import { PlayerStatusIcons } from '#components/players/player-status';
import { usePollingRead } from '#hooks/use-polling-read';
import { playerCopy as copy } from '#copy/en/players';
import { leagueCopy } from '#copy/en/league';
import type { WorldPlayer } from '#models/player-directory';
import type { PublicOffseasonTransaction, PublicContractTerms } from '#models/offseason';
import { TradeActivityDetails } from '#components/league/trade-activity-details';
import '#styles/league.css';
import { LoadingStatus } from '#components/ui/loading-status';
import { EntityAdminTitle } from '#components/management/entity-admin-menu';
import { AwardHistory, PlayerAwardBadge } from '#components/league/award-history';
import { useEditorSession } from '#components/management/session';
import { AdminModifierBadges } from '#components/exhibition/modifier-badges';
import { HiddenProperties } from '#components/management/player/hidden-properties';
import { editorCopy } from '#copy/en/editors';

export function WorldPlayerPage() {
  const { id = '' } = useParams();
  const read = useCallback((signal: AbortSignal) => readWorldPlayer(id, signal), [id]);
  const { result, retry, stale, lastUpdated } = usePollingRead(read, 30000, true);
  const player = result.status === 'ready' ? result.value : undefined;
  useEffect(() => {
    if (player) document.title = leagueCopy.pageTitle(playerDisplayName(player));
  }, [player]);
  return (
    <PageLayout className="league-page">
      <PollingNotice stale={stale} lastUpdated={lastUpdated} retry={retry} />
      {result.status === 'loading' && <LoadingStatus>{copy.loading}</LoadingStatus>}
      {result.status === 'error' && <ReadError message={copy.failed} retry={retry} />}
      {result.status === 'ready' &&
        (player ? <PlayerContent player={player} /> : <h1>{copy.missing}</h1>)}
    </PageLayout>
  );
}
function PlayerContent({ player }: { player: WorldPlayer }) {
  const readContracts = useCallback(
    (signal: AbortSignal) => readPlayerContracts(player.id, signal),
    [player.id],
  );
  const contractRead = usePollingRead(readContracts, 30000, true);
  const scoutingReport = (
    <ScoutingReport
      hasLeague={Boolean(player.team?.leagueId)}
      traits={player.traits}
      grade={player.career?.scoutingGrade}
      report={player.career?.scouting}
    />
  );
  return (
    <>
      <WorldPlayerHeading player={player} />
      <div className="league-sections">
        {player.careerLink && <LaterCareer career={player.careerLink} />}
        {player.career && (player.career.seasons.length || player.career.farm?.seasons.length) ? (
          <PlayerCareer key={player.id} player={player.career} scoutingReport={scoutingReport} />
        ) : (
          <>
            <p>{copy.noGames}</p>
            {scoutingReport}
          </>
        )}
        {player.career && <PlayerVisuals playerId={player.id} throws={player.biography.throws} />}
        <PlayerQuirks quirks={player.quirks} />
        {Boolean(player.favoriteCivicFigures?.length) && (
          <section className="league-panel" aria-labelledby="player-civic-favorites">
            <h2 id="player-civic-favorites">{copy.favoriteCivicFigures}</h2>
            <ul>
              {player.favoriteCivicFigures?.map(({ id, name }) => (
                <li key={id}>{name}</li>
              ))}
            </ul>
          </section>
        )}
        <section className="league-panel" aria-labelledby="player-contract-history">
          <h2 id="player-contract-history">{copy.contracts}</h2>
          {contractRead.result.status === 'loading' && (
            <LoadingStatus>{copy.loading}</LoadingStatus>
          )}
          {contractRead.result.status === 'error' && (
            <ReadError message={copy.failed} retry={contractRead.retry} />
          )}
          {contractRead.result.status === 'ready' && contractRead.result.value && (
            <>
              {contractRead.result.value.current && (
                <ContractTerms
                  terms={contractRead.result.value.current}
                  title={copy.currentContract}
                />
              )}
              {contractRead.result.value.history.length ? (
                <TransactionList entries={contractRead.result.value.history} />
              ) : (
                <p>{copy.noContractHistory}</p>
              )}
            </>
          )}
        </section>
        <AwardHistory type="player" id={player.id} />
        <HonorsSection playerId={player.id} />
        <DisciplineHistory entries={player.disciplineHistory} />
      </div>
    </>
  );
}

function LaterCareer({ career }: { career: NonNullable<WorldPlayer['careerLink']> }) {
  const destinations = {
    manager: { path: 'managers', label: copy.managerCareer },
    coach: { path: 'coaches', label: 'Coach profile' },
    civic: { path: 'civic', label: copy.civicCareer },
  };
  const { path, label } = destinations[career.kind];
  return (
    <section className="league-panel">
      <h2>{copy.laterCareer}</h2>
      <Link to={`/${path}/${encodeURIComponent(career.id)}`}>{label}</Link>
    </section>
  );
}

function WorldPlayerHeading({ player }: { player: WorldPlayer }) {
  const { session } = useEditorSession();
  const { pathname } = useLocation();
  return <PlayerHeadingContent key={`${session?.csrf}/${pathname}/${player.id}`} player={player} />;
}

function PlayerHeadingContent({ player }: { player: WorldPlayer }) {
  const { session } = useEditorSession();
  const [hidden, setHidden] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  const admin =
    session?.account.role === 'admin' && !session.account.mustChange && session.canEditWorld;
  const editTo = player.team
    ? `/manage/teams/${encodeURIComponent(player.team.id)}/players/${encodeURIComponent(player.id)}`
    : `/manage/players/${encodeURIComponent(player.id)}`;
  return (
    <PageHeader>
      <Breadcrumb
        links={[{ href: '/players', label: leagueCopy.players }]}
        current={playerDisplayName(player)}
      />
      <EntityAdminTitle
        editTo={editTo}
        entity={player.name}
        triggerRef={trigger}
        actions={
          admin
            ? [
                {
                  id: 'hidden-properties',
                  label: editorCopy.hiddenProperties,
                  onSelect: () => setHidden(true),
                },
              ]
            : []
        }
      >
        <h1 className="player-name-heading">
          {playerDisplayName(player)}
          {admin && <PlayerHeadingModifiers id={player.id} />}
          <PlayerDisciplineProvider ids={[player.id]}>
            <PlayerDisciplineBadge id={player.id} />
          </PlayerDisciplineProvider>
          <PlayerAwardBadge id={player.id} />
          <PlayerStatusIcons
            player={{
              ...player,
              onInjuredList: player.onInjuredList || player.career?.onInjuredList,
            }}
          />
        </h1>
      </EntityAdminTitle>
      {admin && hidden && (
        <HiddenProperties
          key={`${session.csrf}/${location.pathname}/${player.id}`}
          id={player.id}
          editTo={editTo}
          close={() => setHidden(false)}
          trigger={trigger}
        />
      )}
      <div className="player-profile-summary-row">
        <div className="player-profile-portrait portrait-identity">
          <PortraitAppearance player={player} identity={player.team ?? { portraitCaps: false }} />
          <PlayerEcosystemIcon player={player} />
          {!(player.career && player.team) &&
            (player.team ? (
              <TeamIdentity team={player.team} />
            ) : player.retirementLikelihood !== undefined ? (
              <span className="retirement-status">
                {copy.contemplatingRetirement}
                <span
                  className="retirement-likelihood"
                  title={copy.retirementChance(player.retirementLikelihood)}
                >
                  {Math.round(player.retirementLikelihood * 100)}%
                </span>
              </span>
            ) : (
              <span>{copy.unsigned}</span>
            ))}
          {player.retired && <span>{copy.retired}</span>}
        </div>
        {player.career && player.team ? (
          <PlayerBio player={player.career} debut={player.debut} />
        ) : (
          <PlayerProfileBio
            biography={player.biography}
            positions={player.positions}
            debut={player.debut}
          />
        )}
      </div>
    </PageHeader>
  );
}

function PlayerHeadingModifiers({ id }: { id: string }) {
  const read = useCallback((signal: AbortSignal) => readPlayerModifiers(id, signal), [id]);
  const { result } = usePollingRead(read, 30000, true);
  return result.status === 'ready' ? (
    <AdminModifierBadges modifiers={result.value ?? undefined} level="P" />
  ) : null;
}

function ContractTerms({ terms, title }: { terms: PublicContractTerms; title: string }) {
  return (
    <div className="player-contract-terms">
      <h3>{title}</h3>
      <dl className="player-bio player-bio-compact">
        <div className="player-bio-row">
          <dt>{copy.contractStatuses[terms.status]}</dt>
          <dd>{copy.contractTerms(terms.salary, terms.seasons, terms.totalGuarantee)}</dd>
        </div>
        <div className="player-bio-row">
          <dt>{copy.employer}</dt>
          <dd>{terms.employer.name}</dd>
        </div>
        {terms.assignment && (
          <div className="player-bio-row">
            <dt>{copy.assignment}</dt>
            <dd>{copy.contractAssignment(terms.assignment.name, terms.assignment.status)}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}

function TransactionList({ entries }: { entries: readonly PublicOffseasonTransaction[] }) {
  return (
    <AccordionGroup>
      <AccordionSection title={copy.completedTransactions}>
        <div className="table-scroll">
          <table
            className="league-roster transaction-table"
            aria-label={copy.completedTransactions}
          >
            <thead>
              <tr>
                <th scope="col">{leagueCopy.transactionColumns.type}</th>
                <th scope="col">{leagueCopy.transactionColumns.date}</th>
                <th scope="col">{leagueCopy.transactionColumns.contract}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id}>
                  <th scope="row">
                    <TransactionBadge kind={entry.kind} />
                  </th>
                  <td>
                    <TransactionDate occurredAt={entry.occurredAt} />
                  </td>
                  <td>
                    {entry.contract
                      ? copy.contractTerms(
                          entry.contract.salary,
                          entry.contract.seasons,
                          entry.contract.totalGuarantee,
                        )
                      : '—'}
                    {!entry.trade && entry.team && <> · {entry.team.name}</>}
                    {entry.trade && <TradeActivityDetails trade={entry.trade} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </AccordionSection>
    </AccordionGroup>
  );
}

function PlayerEcosystemIcon({ player }: { player: WorldPlayer }) {
  const ecosystem = player.team?.ecosystem;
  return ecosystem ? <EcosystemIcon ecosystem={ecosystem} /> : null;
}
