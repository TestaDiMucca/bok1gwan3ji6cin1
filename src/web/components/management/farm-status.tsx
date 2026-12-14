import { farmCopy } from '#copy/en/farms';

export function FarmStatus({ status }: { status?: string }) {
  const ready = status === 'ready';
  const label = ready ? farmCopy.ready : status === 'blocked' ? farmCopy.blocked : status;
  return (
    <span className="farm-status-badge" data-state={ready ? 'ready' : (status ?? 'pending')}>
      {label ?? farmCopy.provisioningState}
    </span>
  );
}

export function FarmRosterSlots({ completed, required }: { completed: number; required: number }) {
  return (
    <span className="management-subtext farm-roster-slots">
      {farmCopy.rosterSlots(completed, required)}
    </span>
  );
}
