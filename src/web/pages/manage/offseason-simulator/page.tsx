import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { managementRequest } from '#api/management';
import {
  completeSimulator,
  createSimulator,
  pauseSimulator,
  replaySimulator,
  readSimulatorRun,
  readSimulatorRuns,
  removeSimulator,
  rerunSimulator,
  stepSimulator,
} from '#api/offseason-simulator/client';
import { useEditorSession } from '#components/management/session';
import { ManagementPage } from '#components/management/forms';
import { TabBlock } from '#components/layout/tab-block';
import { useUrlTab } from '#hooks/use-url-tab';
import { Modal } from '#components/ui/dialog';
import { LoadingStatus } from '#components/ui/loading-status';
import type {
  OffseasonSimulatorConfig,
  OffseasonSimulatorRun,
  OffseasonSimulatorScenario,
} from '#models/offseason-simulator';
import { defaultFixedRosterPercentage } from '#models/offseason-simulator';
import { offseasonSimulatorCopy as copy } from '#copy/en/offseason-simulator/copy';
import { CompletionSummary } from './completion-summary.tsx';
import '#styles/offseason-simulator/page.css';

type Tab = 'controls' | 'market' | 'inspector' | 'preview';
type Setup = {
  seed: string;
  poolSize: string;
  fixedRosterPercentage: string;
  scenario: OffseasonSimulatorScenario;
  expiringContracts: string;
  minimumOfferFactor: string;
  annualBudget: string;
  trace: boolean;
};

const initialSetup: Setup = {
  seed: '71',
  poolSize: '48',
  fixedRosterPercentage: String(defaultFixedRosterPercentage),
  scenario: 'neutral',
  expiringContracts: '0',
  minimumOfferFactor: '',
  annualBudget: '',
  trace: false,
};

export function OffseasonSimulatorPage() {
  const { session } = useEditorSession();
  const [setup, setSetup] = useState(initialSetup);
  const [setupOpen, setSetupOpen] = useState(false);
  const setupTrigger = useRef<HTMLButtonElement>(null);
  const [run, setRun] = useState<OffseasonSimulatorRun>();
  const [tab] = useUrlTab<Tab>('tab', 'controls', [
    { id: 'controls' },
    { id: 'market' },
    { id: 'inspector' },
    { id: 'preview' },
  ]);
  const [selectedDecision, setSelectedDecision] = useState<number>();
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void readSimulatorRuns(controller.signal)
      .then(({ runs }) => {
        if (!controller.signal.aborted) {
          const latest = runs.at(-1);
          setRun(latest);
          if (latest)
            setSetup((current) => ({
              ...current,
              fixedRosterPercentage: String(latest.fixedRosterPercentage),
            }));
          setLoaded(true);
        }
      })
      .catch((cause: Error) => {
        if (!controller.signal.aborted) {
          setError(cause.message);
          setLoaded(true);
        }
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (run?.status !== 'running') return;
    const timer = window.setInterval(() => {
      void readSimulatorRun(run.id)
        .then(({ run: latest }) => setRun(latest))
        .catch((cause: Error) => {
          setError(cause.message);
        });
    }, 500);
    return () => window.clearInterval(timer);
  }, [run?.id, run?.status]);
  const csrf = session?.csrf ?? '';

  function config(seed = Number(setup.seed)): OffseasonSimulatorConfig {
    return {
      seed,
      poolSize: Number(setup.poolSize),
      fixedRosterPercentage: Number(setup.fixedRosterPercentage),
      scenario: setup.scenario,
      expiringContracts: Number(setup.expiringContracts || 0),
      ...(setup.minimumOfferFactor !== '' && {
        minimumOfferFactor: Number(setup.minimumOfferFactor),
      }),
      ...(setup.annualBudget !== '' && { annualBudget: Number(setup.annualBudget) }),
      trace: setup.trace,
    };
  }

  async function perform(action: string, work: () => Promise<OffseasonSimulatorRun | void>) {
    setPending(action);
    setError('');
    try {
      const next = await work();
      if (next) setRun(next);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setPending('');
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void perform('generate', async () => {
      const { run: created } = await createSimulator(config(), csrf);
      setRun(created);
      setSetupOpen(false);
      return created;
    });
  }

  async function downloadReport() {
    if (!run) return;
    await perform('report', async () => {
      const report = await managementRequest<unknown>(
        `/api/manage/offseason-simulator/${run.id}/report`,
      );
      const link = document.createElement('a');
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }),
      );
      link.href = url;
      link.download = 'offseason-simulator-report.json';
      link.click();
      URL.revokeObjectURL(url);
    });
  }

  if (!loaded) return <LoadingStatus>{'Loading…'}</LoadingStatus>;
  const actions = run ? runActions(run, csrf, perform, config, setRun, downloadReport) : undefined;

  const setupModal = setupOpen ? (
    <SimulatorSetupModal
      setup={setup}
      pending={pending === 'generate'}
      error={error}
      restoreFocus={setupTrigger}
      onChange={setSetup}
      onClose={() => setSetupOpen(false)}
      onSubmit={submit}
    />
  ) : null;

  const market = run ? <MarketBoard run={run} /> : <EmptyPanel />;
  const inspector = run ? (
    <DecisionInspector
      run={run}
      selectedDecision={selectedDecision}
      onSelect={setSelectedDecision}
    />
  ) : (
    <EmptyPanel />
  );
  const preview = run ? <SpectatorPreview run={run} /> : <EmptyPanel />;

  return (
    <>
      <ManagementPage title={copy.title}>
        <TabBlock
          label={copy.title}
          selected={tab}
          tabs={[
            {
              id: 'controls',
              label: copy.setup,
              content: (
                <>
                  <RunControls
                    setupTrigger={setupTrigger}
                    run={run}
                    pending={pending}
                    error={error}
                    actions={actions}
                    onConfigure={() => setSetupOpen(true)}
                  />
                  {run?.status === 'complete' && <CompletionSummary run={run} />}
                </>
              ),
            },
            { id: 'market', label: copy.board, content: market },
            { id: 'inspector', label: copy.inspector, content: inspector },
            { id: 'preview', label: copy.preview, content: preview },
          ]}
        />
      </ManagementPage>
      {setupModal}
    </>
  );
}

type RunAction = 'step' | 'pause' | 'complete' | 'rerun' | 'replay' | 'return' | 'reset' | 'report';
type RunActions = Record<RunAction, () => void>;
type Perform = (action: string, work: () => Promise<OffseasonSimulatorRun | void>) => Promise<void>;

function runActions(
  run: OffseasonSimulatorRun,
  csrf: string,
  perform: Perform,
  config: (seed?: number) => OffseasonSimulatorConfig,
  setRun: (run?: OffseasonSimulatorRun) => void,
  downloadReport: () => Promise<void>,
): RunActions {
  return {
    step: () => void perform('step', async () => (await stepSimulator(run.id, csrf)).run),
    pause: () => void perform('pause', async () => (await pauseSimulator(run.id, csrf)).run),
    complete: () =>
      void perform('complete', async () => (await completeSimulator(run.id, csrf)).run),
    rerun: () =>
      void perform('rerun', async () => (await rerunSimulator(run.id, config(run.seed), csrf)).run),
    replay: () => void perform('replay', async () => (await replaySimulator(run.id)).run),
    return: () => void perform('return', async () => (await readSimulatorRun(run.id)).run),
    reset: () =>
      void perform('reset', async () => {
        await removeSimulator(run.id, csrf);
        setRun(undefined);
      }),
    report: () => void downloadReport(),
  };
}

function RunControls({
  setupTrigger,
  run,
  pending,
  error,
  actions,
  onConfigure,
}: {
  setupTrigger: RefObject<HTMLButtonElement | null>;
  run?: OffseasonSimulatorRun;
  pending: string;
  error: string;
  actions?: RunActions;
  onConfigure: () => void;
}) {
  return (
    <section className="league-panel management-panel">
      <h2>{copy.setup}</h2>
      <div className="management-actions simulator-actions">
        <button
          ref={setupTrigger}
          className="management-primary"
          disabled={Boolean(pending)}
          onClick={onConfigure}
        >
          {copy.configure}
        </button>
        {run && actions && <RunActionButtons run={run} pending={pending} actions={actions} />}
      </div>
      {run ? (
        <div className="simulator-status" data-testid="simulator-run-status" aria-live="polite">
          <span>
            {copy.status}: <strong>{copy[run.status]}</strong>
          </span>
          <span>
            {copy.phase}: <strong>{run.phase}</strong>
          </span>
          <span>
            {copy.round}: <strong>{run.round}</strong>
          </span>
          <span>
            {copy.fixedRoster}: <strong>{run.fixedRosterPercentage}%</strong>
          </span>
          <span>
            {run.mode === 'rerun' ? copy.rerunMode : run.mode === 'replay' ? copy.replay : 'Run'} ·
            Seed {run.seed}
          </span>
          {run.blockedReason && <p role="alert">{run.blockedReason}</p>}
          {run.traceTruncated && <p>{copy.traceTruncated}</p>}
        </div>
      ) : (
        <p className="management-subtext">{copy.noRun}</p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

function RunActionButtons({
  run,
  pending,
  actions,
}: {
  run: OffseasonSimulatorRun;
  pending: string;
  actions: RunActions;
}) {
  return (
    <>
      <button
        type="button"
        disabled={Boolean(pending) || run.status === 'running'}
        onClick={actions.step}
      >
        {copy.step}
      </button>
      {run.status === 'running' ? (
        <button type="button" disabled={Boolean(pending)} onClick={actions.pause}>
          {copy.pause}
        </button>
      ) : (
        <button
          type="button"
          disabled={Boolean(pending) || run.status === 'complete'}
          onClick={actions.complete}
        >
          {copy.finish}
        </button>
      )}
      <button
        type="button"
        disabled={Boolean(pending) || run.status === 'running'}
        onClick={actions.rerun}
      >
        {copy.rerun}
      </button>
      {run.mode === 'replay' ? (
        <button type="button" disabled={Boolean(pending)} onClick={actions.return}>
          {copy.exitReplay}
        </button>
      ) : (
        <button type="button" disabled={Boolean(pending)} onClick={actions.replay}>
          {copy.replay}
        </button>
      )}
      <button type="button" disabled={Boolean(pending)} onClick={actions.reset}>
        {copy.reset}
      </button>
      <button type="button" disabled={Boolean(pending)} onClick={actions.report}>
        {copy.report}
      </button>
    </>
  );
}

function DecisionInspector({
  run,
  selectedDecision,
  onSelect,
}: {
  run: OffseasonSimulatorRun;
  selectedDecision?: number;
  onSelect: (id?: number) => void;
}) {
  const [team, setTeam] = useState('');
  const [windowKey, setWindowKey] = useState('');
  const teamId = run.clubs.some(({ id }) => id === team) ? team : (run.clubs[0]?.id ?? '');
  const teamDecisions = run.decisions.filter(({ teamId: id }) => id === teamId);
  const windows = [
    ...new Map(
      teamDecisions.map((decision) => [
        `${decision.phase}:${decision.round}`,
        `${decision.phase} ${decision.round}`,
      ]),
    ),
  ];
  const selectedWindow = windows.some(([key]) => key === windowKey)
    ? windowKey
    : (windows[0]?.[0] ?? '');
  const choices = teamDecisions.filter(
    ({ phase, round }) => `${phase}:${round}` === selectedWindow,
  );
  const selected = choices.find(({ id }) => id === selectedDecision) ?? choices[0];

  return (
    <section className="league-panel simulator-inspector">
      <h2>{copy.inspector}</h2>
      {!run.traceEnabled ? (
        <p>{copy.noTrace}</p>
      ) : (
        <>
          <p>
            {run.traceRows} bounded trace rows · {copy.synthetic}
          </p>
          <label>
            {copy.club}
            <select
              aria-label={copy.club}
              value={teamId}
              onChange={(event) => setTeam(event.currentTarget.value)}
            >
              {run.clubs.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {copy.round}
            <select
              aria-label={copy.round}
              value={selectedWindow}
              onChange={(event) => setWindowKey(event.currentTarget.value)}
            >
              {windows.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            {copy.player}
            <select
              aria-label={copy.player}
              value={selected?.id ?? ''}
              onChange={(event) => onSelect(Number(event.currentTarget.value))}
            >
              {choices.map((decision) => (
                <option key={decision.id} value={decision.id}>
                  {decision.playerName} · {decisionOutcome(decision.outcome)}
                  {decision.reason ? ` · ${decision.reason}` : ''}
                </option>
              ))}
            </select>
          </label>
          {selected ? (
            <details open>
              <summary>
                {copy.details}: {selected.playerName} · {decisionOutcome(selected.outcome)}
              </summary>
              <pre data-testid="simulator-decision-details">
                {JSON.stringify(selected.details, null, 2)}
              </pre>
            </details>
          ) : (
            <p>{copy.noDecisions}</p>
          )}
        </>
      )}
    </section>
  );
}

function decisionOutcome(outcome: string) {
  return ['rejected', 'skipped', 'not-shortlisted', 'declined', 'stale'].includes(outcome)
    ? copy.noAction
    : outcome;
}

function SpectatorPreview({ run }: { run: OffseasonSimulatorRun }) {
  return (
    <section className="league-panel">
      <h2>{copy.preview}</h2>
      {run.spectatorPreview.progress && (
        <p>
          {copy.phase}: {run.spectatorPreview.progress.phase}
          {run.spectatorPreview.progress.blocked && ` · ${copy.publicBlocked}`}
        </p>
      )}
      <TransactionList run={run} publicOnly />
    </section>
  );
}

function SimulatorSetupModal({
  setup,
  pending,
  error,
  restoreFocus,
  onChange,
  onClose,
  onSubmit,
}: {
  setup: Setup;
  pending: boolean;
  error: string;
  restoreFocus: RefObject<HTMLButtonElement | null>;
  onChange: (setup: Setup) => void;
  onClose: () => void;
  onSubmit: (event: FormEvent) => void;
}) {
  return (
    <Modal
      className="simulator-setup-modal"
      title={copy.setup}
      onClose={onClose}
      restoreFocus={restoreFocus}
      busy={pending}
    >
      <div className="editor-screens">
        <div className="editor-screen">
          <form className="simulator-setup" onSubmit={onSubmit}>
            <label>
              {copy.seed}
              <input
                aria-label={copy.seed}
                type="number"
                min={0}
                max={4294967295}
                step={1}
                value={setup.seed}
                onChange={(event) => onChange({ ...setup, seed: event.currentTarget.value })}
              />
            </label>
            <label>
              {copy.poolSize}
              <input
                aria-label={copy.poolSize}
                type="number"
                min={1}
                max={128}
                step={1}
                value={setup.poolSize}
                onChange={(event) => onChange({ ...setup, poolSize: event.currentTarget.value })}
              />
            </label>
            <label>
              {copy.scenario}
              <select
                value={setup.scenario}
                onChange={(event) =>
                  onChange({
                    ...setup,
                    scenario: event.currentTarget.value as OffseasonSimulatorScenario,
                  })
                }
              >
                {Object.entries(copy.scenarios).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <details className="simulator-advanced">
              <summary>{copy.advanced}</summary>
              <label>
                {copy.fixedRosterPercentage}
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={setup.fixedRosterPercentage}
                  onChange={(event) =>
                    onChange({ ...setup, fixedRosterPercentage: event.currentTarget.value })
                  }
                />
              </label>
              <label>
                {copy.expiring}
                <input
                  type="number"
                  min={0}
                  max={25}
                  step={1}
                  value={setup.expiringContracts}
                  onChange={(event) =>
                    onChange({ ...setup, expiringContracts: event.currentTarget.value })
                  }
                />
              </label>
              <label>
                {copy.offerFactor}
                <input
                  type="number"
                  min={0}
                  max={2}
                  step={0.05}
                  value={setup.minimumOfferFactor}
                  onChange={(event) =>
                    onChange({ ...setup, minimumOfferFactor: event.currentTarget.value })
                  }
                />
              </label>
              <label>
                {copy.annualBudget}
                <input
                  type="number"
                  min={1}
                  max={1000000}
                  step={100}
                  value={setup.annualBudget}
                  onChange={(event) =>
                    onChange({ ...setup, annualBudget: event.currentTarget.value })
                  }
                />
              </label>
              <label className="simulator-check">
                <input
                  type="checkbox"
                  checked={setup.trace}
                  onChange={(event) => onChange({ ...setup, trace: event.currentTarget.checked })}
                />
                {copy.trace}
              </label>
            </details>
            {error && <p role="alert">{error}</p>}
            <div className="management-actions simulator-actions">
              <button className="management-primary" disabled={pending}>
                {pending ? 'Generating…' : copy.generate}
              </button>
            </div>
          </form>
        </div>
      </div>
    </Modal>
  );
}

function EmptyPanel() {
  return (
    <section className="league-panel">
      <p>{copy.noRun}</p>
    </section>
  );
}

function MarketBoard({ run }: { run: OffseasonSimulatorRun }) {
  return (
    <>
      <section className="league-panel">
        <h2>{copy.board}</h2>
        <p>
          {run.unsignedPool} unsigned players · {run.poolSize} generated for this run
        </p>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>{copy.club}</th>
                <th>{copy.roster}</th>
                <th>{copy.need}</th>
                <th>{copy.budget}</th>
                <th>{copy.commitments}</th>
                <th>{copy.quirks}</th>
              </tr>
            </thead>
            <tbody>
              {run.clubs.map((club) => (
                <tr key={club.id}>
                  <th scope="row">{club.name}</th>
                  <td>
                    {club.batters} B · {club.pitchers} P
                  </td>
                  <td>
                    {club.batterNeed} B · {club.pitcherNeed} P
                  </td>
                  <td>{club.annualBudget.toLocaleString()}</td>
                  <td>{club.commitments.toLocaleString()}</td>
                  <td>{club.quirks.join(', ') || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="league-panel">
        <h2>{copy.timeline}</h2>
        <TransactionList run={run} />
      </section>
    </>
  );
}

function TransactionList({
  run,
  publicOnly = false,
}: {
  run: OffseasonSimulatorRun;
  publicOnly?: boolean;
}) {
  const rows = publicOnly
    ? run.spectatorPreview.transactions.map((entry) => ({
        id: entry.id,
        occurredAt: entry.occurredAt,
        kind: entry.kind,
        player: entry.player,
        team: entry.team,
        detail: entry.contract
          ? `${entry.contract.salary.toLocaleString()} × ${entry.contract.seasons}`
          : '',
      }))
    : run.timeline;
  return rows.length ? (
    <ol className="simulator-timeline">
      {rows.map((entry) => (
        <li key={entry.id}>
          <time dateTime={new Date(entry.occurredAt).toISOString()}>
            {new Date(entry.occurredAt).toLocaleString()}
          </time>
          {' · '}
          {entry.kind}
          {' · '}
          {entry.player?.name ?? 'Roster need'}
          {' · '}
          {entry.team.name}
          {entry.detail && ` · ${entry.detail}`}
        </li>
      ))}
    </ol>
  ) : (
    <p>No committed transactions yet.</p>
  );
}
