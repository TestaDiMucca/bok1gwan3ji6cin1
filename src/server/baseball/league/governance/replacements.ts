import type { DatabaseSync } from 'node:sqlite';
import { invalid, object } from '#server/application/management/errors';
import { inTransaction } from '#server/infrastructure/storage/database';
import { governancePolicy } from './profiles.ts';
import { decideProposal, type FundingChange, type SponsorChange } from './decision-store.ts';
import { sponsorshipFits } from '#server/world/city-economy/sponsorships';
import { economyYear } from '#server/world/city-economy/businesses';

/** Replace an uncommitted proposal while retaining its previous version. */
export function replaceProposal(
  db: DatabaseSync,
  id: string,
  input: unknown,
  actor: string,
  now: number,
) {
  const replace = () => {
    const body = object(input);
    const row = db.prepare('SELECT * FROM league_decisions WHERE id=?').get(id);
    if (!row) invalid('The proposal does not exist.');
    const old = JSON.parse(String(row.proposal)) as Record<string, unknown>;
    const next = object(body.proposal);
    const policy = governancePolicy(db, String(row.league_id));
    let proposal: Record<string, unknown>;
    if (row.category === 'funding') {
      if (!Array.isArray(next.changes)) invalid('Provide the club adjustments.');
      const submitted = next.changes;
      const changes = old.changes as FundingChange[];
      if (submitted.length !== changes.length) invalid('Keep the original club snapshot.');
      const updated = changes.map((change) => {
        const item = submitted.find((c: unknown) => object(c).teamId === change.teamId);
        if (!item) invalid('Keep the original club snapshot.');
        const adjustment = object(item).adjustment;
        if (
          !Number.isSafeInteger(adjustment) ||
          Math.abs(Number(adjustment)) > Math.floor((change.base * policy.fundingPercent) / 100)
        )
          invalid('A club adjustment exceeds the funding limit.');
        return { ...change, adjustment: Number(adjustment) };
      });
      const limit = Math.floor(
        (updated.reduce((sum, c) => sum + c.base, 0) * policy.leaguePercent) / 100,
      );
      if (updated.reduce((sum, c) => sum + Math.abs(c.adjustment), 0) > limit)
        invalid('The adjustments exceed the league funding limit.');
      proposal = { ...old, changes: updated };
      db.prepare('UPDATE league_funding_proposals SET snapshot=? WHERE decision_id=?').run(
        JSON.stringify(updated),
        id,
      );
    } else if (row.category === 'sponsorship') {
      const original = old as unknown as SponsorChange;
      const amount = Number(next.amount);
      const business = String(next.businessId ?? '');
      const city = db.prepare('SELECT city_id FROM teams WHERE id=?').get(original.teamId)
        ?.city_id as string | null;
      if (
        !Number.isSafeInteger(amount) ||
        amount < 1 ||
        !sponsorshipFits(db, business, city, amount, economyYear(now), policy.sponsorshipMax)
      )
        invalid('Choose an eligible business and an amount within the sponsorship limit.');
      proposal = { ...old, businessId: business, amount };
    } else invalid('Unknown decision category.');
    decideProposal(db, id, { action: 'approve', revision: body.revision }, actor);
    db.prepare('INSERT INTO league_decision_versions VALUES(?,?,?,?,?,?)').run(
      id,
      Number(row.revision),
      String(row.proposal),
      String(row.status),
      row.approver as string | null,
      actor,
    );
    db.prepare('UPDATE league_decisions SET proposal=? WHERE id=?').run(
      JSON.stringify(proposal),
      id,
    );
  };
  return db.isTransaction ? replace() : inTransaction(db, replace);
}
