import type { DatabaseSync } from 'node:sqlite';
import {
  returnClubToAutomaticFunding,
  setManualClubBudget,
} from '#server/baseball/offseason/finance/funding';
import { activity } from '#server/application/management/accounts';
import { invalid, object } from '#server/application/management/errors';

export function editClubBudget(
  db: DatabaseSync,
  id: string,
  input: unknown,
  actor: string,
  accountId: string,
) {
  const row = object(input);
  if (
    !Number.isSafeInteger(row.revision) ||
    typeof row.operationKey !== 'string' ||
    !/^[a-zA-Z0-9-]{8,100}$/.test(row.operationKey) ||
    typeof row.reason !== 'string' ||
    row.reason.trim().length < 5 ||
    row.reason.trim().length > 500
  )
    invalid('Enter a reason and current budget revision.');
  const operationKey = `admin:${accountId}:${row.operationKey}`;
  const replayed = db
    .prepare('SELECT 1 FROM club_budget_adjustments WHERE operation_key=?')
    .get(operationKey);
  const reason = row.reason.trim();
  if (row.action === 'manual') {
    if (!Number.isSafeInteger(row.annualBudget) || Number(row.annualBudget) < 1)
      invalid('Enter a positive annual budget.');
    setManualClubBudget(
      db,
      id,
      Number(row.annualBudget),
      operationKey,
      Date.now(),
      Number(row.revision),
    );
    if (!replayed) activity(db, actor, `Set manual club budget (${reason})`, id);
  } else if (row.action === 'automatic') {
    returnClubToAutomaticFunding(db, id, operationKey, Date.now(), Number(row.revision));
    if (!replayed) activity(db, actor, `Restored automatic club funding (${reason})`, id);
  } else invalid('Choose manual or automatic funding.');
}
