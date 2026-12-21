import { useState } from 'react';
import { useEditorSession } from './session.tsx';
import { SaveStatus, ReadStatus } from './forms.tsx';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import { governanceCopy as copy } from '#copy/en/governance';
import type { GovernancePolicy } from '#models/league/governance';
import { AccordionGroup, AccordionSection } from '#components/ui/accordion';
import { SelectField } from '#components/ui/controls';

interface Decision {
  id: string;
  targetNumber: number;
  category: string;
  subject: string;
  status: string;
  revision: number;
  proposal: unknown;
  evidence: unknown;
  receipt: unknown;
  approver: string | null;
  versions: unknown[];
}
interface Governance {
  policy: GovernancePolicy;
  revision: number;
  presidentId: string | null;
  presidents: { id: string; name: string; leagueId: string | null }[];
  decisions: Decision[];
}
const base = '/api/manage/governance';

export function LeagueGovernance({ leagueId }: { leagueId: string }) {
  const { session } = useEditorSession();
  return session?.account.role === 'admin' ? <GovernanceEditor leagueId={leagueId} /> : null;
}
function GovernanceEditor({ leagueId }: { leagueId: string }) {
  const path = `${base}/leagues/${encodeURIComponent(leagueId)}`;
  const read = useManagementRead<Governance>(path);
  const write = useManagementWrite();
  async function save(form: FormData) {
    if (!read.data) return;
    const policy = { ...read.data.policy };
    for (const key of [
      'autonomy',
      'rules',
      'funding',
      'sponsorship',
      'rulesEnabled',
      'fundingEnabled',
      'sponsorshipEnabled',
    ] as const)
      Object.assign(policy, { [key]: form.has(key) });
    for (const key of ['fundingPercent', 'leaguePercent', 'sponsorshipMax'] as const)
      Object.assign(policy, { [key]: Number(form.get(key)) });
    if (
      (
        await write.write(path, 'PUT', {
          policy,
          revision: read.data.revision,
          presidentId: String(form.get('presidentId') ?? '') || null,
        })
      ).ok
    )
      read.refresh();
  }
  async function decide(d: Decision, action: 'approve' | 'reject') {
    if (
      (
        await write.write(`${base}/decisions/${encodeURIComponent(d.id)}`, 'POST', {
          action,
          revision: d.revision,
        })
      ).ok
    )
      read.refresh();
  }
  async function replace(d: Decision, proposal: unknown) {
    const result = await write.write(`${base}/decisions/${encodeURIComponent(d.id)}`, 'POST', {
      action: 'replace',
      revision: d.revision,
      proposal,
    });
    if (result.ok) read.refresh();
  }
  const data = read.data;
  return (
    <section className="league-panel management-panel">
      <h2>{copy.governance}</h2>
      {!data && <ReadStatus error={read.error} retry={read.refresh} />}
      {data && (
        <>
          <form
            key={data.revision}
            className="management-fields"
            onSubmit={(event) => {
              event.preventDefault();
              void save(new FormData(event.currentTarget));
            }}
          >
            <SelectField
              label={copy.president}
              name="presidentId"
              defaultValue={data.presidentId ?? ''}
            >
              <option value="">{copy.vacancy}</option>
              {data.presidents
                .filter((p) => !p.leagueId || p.leagueId === leagueId)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </SelectField>
            <label>
              <input type="checkbox" name="autonomy" defaultChecked={data.policy.autonomy} />{' '}
              {copy.autonomy}
            </label>
            {(['rules', 'funding', 'sponsorship'] as const).map((category) => (
              <fieldset key={category} className="management-fields">
                <legend>{copy[category]}</legend>
                <label>
                  <input
                    type="checkbox"
                    name={category + 'Enabled'}
                    defaultChecked={
                      data.policy[
                        (category + 'Enabled') as
                          'rulesEnabled' | 'fundingEnabled' | 'sponsorshipEnabled'
                      ]
                    }
                  />{' '}
                  {copy.enabled}
                </label>
                <label>
                  <input type="checkbox" name={category} defaultChecked={data.policy[category]} />{' '}
                  {copy.automatic}
                </label>
              </fieldset>
            ))}
            {(['fundingPercent', 'leaguePercent', 'sponsorshipMax'] as const).map((key) => (
              <label key={key}>
                {copy[key]}
                <input
                  name={key}
                  type="number"
                  min={0}
                  max={key === 'fundingPercent' ? 5 : key === 'leaguePercent' ? 2 : undefined}
                  defaultValue={data.policy[key]}
                  required
                />
              </label>
            ))}
            <button disabled={write.pending}>{copy.save}</button>
          </form>
          <h3>{copy.decisions}</h3>
          <AccordionGroup>
            {data.decisions.map((d) => (
              <AccordionSection
                key={d.id}
                title={`${d.category} · ${d.targetNumber} · ${d.status}`}
              >
                {d.subject && <p>{d.subject}</p>}
                <pre>{JSON.stringify(d.proposal, null, 2)}</pre>
                <details>
                  <summary>{copy.reason}</summary>
                  <pre>
                    {JSON.stringify(
                      { evidence: d.evidence, approver: d.approver, receipt: d.receipt },
                      null,
                      2,
                    )}
                  </pre>
                </details>
                {d.versions.length > 0 && (
                  <details>
                    <summary>{copy.history}</summary>
                    <pre>{JSON.stringify(d.versions, null, 2)}</pre>
                  </details>
                )}
                {['pending', 'approved'].includes(d.status) && (
                  <div className="management-actions">
                    <button
                      type="button"
                      disabled={write.pending}
                      onClick={() => void decide(d, 'approve')}
                    >
                      {copy.approve}
                    </button>
                    <button
                      type="button"
                      disabled={write.pending}
                      onClick={() => void decide(d, 'reject')}
                    >
                      {copy.reject}
                    </button>
                  </div>
                )}
                {['pending', 'approved'].includes(d.status) && d.category !== 'rules' && (
                  <ProposalReplacement
                    key={d.revision}
                    decision={d}
                    pending={write.pending}
                    replace={replace}
                  />
                )}
              </AccordionSection>
            ))}
          </AccordionGroup>
        </>
      )}
      <SaveStatus {...write} />
      {data && read.error && <ReadStatus error={read.error} retry={read.refresh} />}
    </section>
  );
}

function ProposalReplacement({
  decision,
  pending,
  replace,
}: {
  decision: Decision;
  pending: boolean;
  replace: (decision: Decision, proposal: unknown) => Promise<void>;
}) {
  const [error, setError] = useState(false);
  return (
    <details>
      <summary>{copy.replace}</summary>
      <form
        className="management-fields"
        onSubmit={(event) => {
          event.preventDefault();
          let proposal: unknown;
          try {
            proposal = JSON.parse(String(new FormData(event.currentTarget).get('proposal')));
          } catch {
            setError(true);
            return;
          }
          setError(false);
          void replace(decision, proposal);
        }}
      >
        <label>
          {copy.proposal}
          <textarea
            name="proposal"
            defaultValue={JSON.stringify(decision.proposal, null, 2)}
            rows={8}
            required
          />
        </label>
        {error && <p role="alert">{copy.invalidProposal}</p>}
        <button disabled={pending}>{copy.replace}</button>
      </form>
    </details>
  );
}
