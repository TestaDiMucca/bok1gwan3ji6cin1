export const presidentApproaches = ['traditional', 'growth', 'balance', 'experimental'] as const;
export type PresidentApproach = (typeof presidentApproaches)[number];
export interface GovernancePolicy {
  readonly autonomy: boolean;
  readonly rules: boolean;
  readonly funding: boolean;
  readonly sponsorship: boolean;
  readonly rulesEnabled: boolean;
  readonly fundingEnabled: boolean;
  readonly sponsorshipEnabled: boolean;
  readonly fundingPercent: number;
  readonly leaguePercent: number;
  readonly sponsorshipMax: number;
}
export const defaultGovernancePolicy: GovernancePolicy = {
  autonomy: false,
  rules: false,
  funding: false,
  sponsorship: false,
  rulesEnabled: true,
  fundingEnabled: true,
  sponsorshipEnabled: true,
  fundingPercent: 5,
  leaguePercent: 2,
  sponsorshipMax: 0,
};
export type DecisionCategory = 'rules' | 'funding' | 'sponsorship';
export type DecisionStatus =
  'pending' | 'approved' | 'rejected' | 'expired' | 'superseded' | 'applied';
