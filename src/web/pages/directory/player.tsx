import { useCallback, useEffect } from 'react';
import { useParams } from 'react-router';
import { readPlayerContracts, readWorldPlayer } from '#api/players';
import { PageHeader, PageLayout } from '#components/layout/page';
import { Breadcrumb } from '#components/navigation/breadcrumb';
import { ReadError } from '#components/league/read-error';
import { PlayerCareer } from '#components/league/player/player-career';
import {
  PlayerBio,
  PlayerProfileBio,
  PlayerQuirks,
  ScoutingReport,
} from '#components/league/player/player-profile';
import { PlayerCard } from '#components/players/player-card';
import { InjuryStatus } from '#components/players/player-status';
import { usePollingRead } from '#hooks/use-polling-read';
import { playerCopy as copy } from '#copy/en/players';
import { leagueCopy } from '#copy/en/league';
import type { WorldPlayer } from '#models/player-directory';
import type { PublicOffseasonTransaction, PublicContractTerms } from '#models/offseason';
import '#styles/league.css';
import { LoadingStatus } from '#components/ui/loading-status';
import { EntityAdminTitle } from '#components/management/entity-admin-menu';

export function WorldPlayerPage() {
  const { id = '' } = useParams();
  const read = useCallback((signal: AbortSignal) => readWorldPlayer(id, signal), [id]);
  const { result, retry } = usePollingRead(read, 30000, true);
  const player = result.status === 'ready' ? result.value : undefined;
  useEffect(() => {
    if (player) document.title = leagueCopy.pageTitle(player.name);
  }, [player]);
  return (
    <PageLayout className="league-page">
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
  return (
    <>
      <PageHeader>
        <Breadcrumb
          links={[{ href: '/players', label: leagueCopy.players }]}
          current={player.name}
        />
        <EntityAdminTitle
          editTo={
            player.team
              ? `/manage/teams/${encodeURIComponent(player.team.id)}/players/${encodeURIComponent(player.id)}`
              : `/manage/players/${encodeURIComponent(player.id)}`
          }
          entity={player.name}
        >
          <h1 className="player-name-heading">
            {player.name}
            {(player.onInjuredList || player.career?.onInjuredList) && <InjuryStatus />}
          </h1>
        </EntityAdminTitle>
        <div className="player-profile-summary-row">
          <PlayerCard player={player} />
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
      <div className="league-sections">
        {player.career?.seasons.length ? (
          <PlayerCareer key={player.id} player={player.career} />
        ) : (
          <p>{copy.noGames}</p>
        )}
        {player.farmPeriods && player.farmPeriods.length > 0 && (
          <section className="league-panel" aria-labelledby="farm-period-heading">
            <h2 id="farm-period-heading">{copy.farmPeriods}</h2>
            <ul className="management-list">
              {player.farmPeriods.map((period) => (
                <li key={`${period.year}:${period.classification}`}>
                  {copy.farmPeriod(period.year, period.classification)} ·{' '}
                  {period.batting.pa || period.batting.g
                    ? copy.farmBatting(
                        period.games,
                        period.batting.pa ?? 0,
                        period.batting.h ?? 0,
                        period.batting.hr ?? 0,
                      )
                    : copy.farmPitching(
                        period.games,
                        Math.floor((period.pitching.outs ?? 0) / 3),
                        period.pitching.er ?? 0,
                      )}
                </li>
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
        <ScoutingReport
          hasLeague={Boolean(player.team?.leagueId)}
          traits={player.traits}
          grade={player.career?.scoutingGrade}
          report={player.career?.scouting}
        />
        <PlayerQuirks quirks={player.quirks} />
      </div>
    </>
  );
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
    <ul className="league-list">
      {entries.map((entry) => (
        <li key={entry.id}>
          <span>{copy.transactionKinds[entry.kind]}</span> ·{' '}
          {new Date(entry.occurredAt).toLocaleDateString()}
          {entry.contract && (
            <>
              {' · '}
              {copy.contractTerms(
                entry.contract.salary,
                entry.contract.seasons,
                entry.contract.totalGuarantee,
              )}
            </>
          )}
          {entry.team && ` · ${entry.team.name}`}
        </li>
      ))}
    </ul>
  );
}
