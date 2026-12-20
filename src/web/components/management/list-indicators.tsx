import { Wallet } from 'lucide-react';
import { useManagementRead } from '#hooks/use-management';
import { FieldTooltip, TooltipScope } from '#components/ui/menu-controls';
import { TeamCohesion } from '#components/league/teams/team-cohesion';
import { quirkCopy } from '#copy/en/quirks';
import { frontOfficeCopy } from '#copy/en/front-office';
import { managementCopy } from '#copy/en/management';
import type { PlayerQuirk } from '#models/differentiation';
import type { ManagerQuirk } from '#models/manager-quirks';
import type { ManagedTeamIndicators } from '#models/management-indicators';
import { TeamModifierBadges } from '#components/league/teams/team-modifier-badges';

export function PlayerQuirkBadges({ quirks = [] }: { quirks?: readonly PlayerQuirk[] }) {
  return quirks.length ? (
    <ul className="quirk-badges management-quirk-badges" aria-label={quirkCopy.label}>
      {quirks.map(({ key }) => (
        <li key={key}>{quirkCopy.player[key]}</li>
      ))}
    </ul>
  ) : null;
}

export function ManagerQuirkBadges({ quirks = [] }: { quirks?: readonly ManagerQuirk[] }) {
  return quirks.length ? (
    <ul className="quirk-badges management-quirk-badges" aria-label={quirkCopy.label}>
      {quirks.map(({ key }) => (
        <li key={key}>{quirkCopy.manager[key]}</li>
      ))}
    </ul>
  ) : null;
}

export function useManagedTeamIndicators() {
  const read = useManagementRead<Record<string, ManagedTeamIndicators>>(
    '/api/manage/teams/indicators',
  );
  return read.data ?? {};
}

export function TeamListIndicators({ id, data }: { id: string; data?: ManagedTeamIndicators }) {
  return (
    <>
      {!!data?.quirks.length && (
        <ul className="quirk-badges management-quirk-badges">
          {data.quirks.map((key) => (
            <li key={key}>{frontOfficeCopy[key]}</li>
          ))}
        </ul>
      )}
      <span className="management-row-indicators">
        {data?.salaryShare !== undefined && (
          <TooltipScope>
            <FieldTooltip
              label={managementCopy.salaryCommitted}
              text={managementCopy.salaryCommitted}
            >
              <span
                className="portrait-identity"
                tabIndex={0}
                aria-label={managementCopy.salaryCommitted}
              >
                <Wallet size={16} aria-hidden="true" /> {Math.round(data.salaryShare * 100)}%
              </span>
            </FieldTooltip>
          </TooltipScope>
        )}
        {data?.cohesion && <TeamCohesion band={data.cohesion} />}
        <TeamModifierBadges id={id} />
      </span>
    </>
  );
}
