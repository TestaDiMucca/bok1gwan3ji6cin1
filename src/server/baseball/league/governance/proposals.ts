import type { DatabaseSync } from 'node:sqlite';
import { governancePolicy, ensurePresident } from './profiles.ts';
import {
  decisionPermitted,
  finishDecision,
  governanceVersion,
  type FundingChange,
  type SponsorChange,
} from './decision-store.ts';
import type {
  DecisionCategory,
  PresidentApproach,
  GovernancePolicy,
} from '#models/league/governance';
import { normalAutomaticBase } from '#server/baseball/offseason/finance/funding';
import { frontOfficePolicyRecord } from '#server/baseball/offseason/windows/repository';
import { syncClubSeasons } from '#server/baseball/offseason/finance/ordinals';
import { availableSponsorship, sponsorshipFits } from '#server/world/city-economy/sponsorships';
import { economyYear } from '#server/world/city-economy/businesses';
import { cityEconomyPolicy } from '#data/city-economy/policy';
import { parseLeagueRules } from '#server/application/management/leagues/rules';
import type { LeagueClass } from '#models/league/classification';
import type { LeagueRules } from '#models/league/league';

function addDecision(
  db: DatabaseSync,
  league: string,
  target: number,
  president: string,
  category: DecisionCategory,
  subject: string,
  proposal: unknown,
  evidence: unknown,
  automatic: boolean,
) {
  const id = JSON.stringify([league, target, category, subject]);
  db.prepare(
    `INSERT OR IGNORE INTO league_decisions
    (id,league_id,target_number,president_id,category,subject,policy_version,evidence,proposal,status,approver)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    league,
    target,
    president,
    category,
    subject,
    governanceVersion,
    JSON.stringify(evidence),
    JSON.stringify(proposal),
    automatic ? 'approved' : 'pending',
    automatic ? governanceVersion : null,
  );
  return id;
}

interface ProposalContext {
  leagueId: string;
  target: number;
  presidentId: string;
  approach: PresidentApproach;
  policy: GovernancePolicy;
  evidence: {
    approach: PresidentApproach;
    policy: GovernancePolicy;
    precedingSeason: string;
    effectiveSeason: number;
  };
}

function automatic(ctx: ProposalContext, category: DecisionCategory) {
  return ctx.policy.autonomy && ctx.policy[category];
}

function proposeRule(
  db: DatabaseSync,
  ctx: ProposalContext,
  rules: LeagueRules,
  classification: LeagueClass,
) {
  const key = 'regularSeasonAutomaticRunner';
  const current = rules[key];
  parseLeagueRules({ ...rules, [key]: !current }, classification);
  addDecision(
    db,
    ctx.leagueId,
    ctx.target,
    ctx.presidentId,
    'rules',
    '',
    {
      key,
      current,
      proposed: !current,
      reason: 'Try a reversible extra-inning rule for one season.',
    },
    ctx.evidence,
    automatic(ctx, 'rules'),
  );
}

function proposeFunding(db: DatabaseSync, ctx: ProposalContext, bases: FundingChange[]) {
  if (
    !bases.length ||
    db
      .prepare('SELECT 1 FROM league_funding_proposals WHERE league_id=? AND target_number=?')
      .get(ctx.leagueId, ctx.target)
  )
    return;
  let available = Math.floor(
    (bases.reduce((n, c) => n + c.base, 0) * ctx.policy.leaguePercent) / 100,
  );
  const median = [...bases].sort((a, b) => a.base - b.base)[Math.floor(bases.length / 2)].base;
  for (const club of bases) {
    const direction = ctx.approach === 'growth' ? 1 : Math.sign(median - club.base);
    const amount = Math.min(available, Math.floor((club.base * ctx.policy.fundingPercent) / 100));
    club.adjustment = direction * amount;
    available -= amount * Math.abs(direction);
  }
  if (!bases.some((c) => c.adjustment)) return;
  const id = addDecision(
    db,
    ctx.leagueId,
    ctx.target,
    ctx.presidentId,
    'funding',
    '',
    {
      changes: bases,
      reason:
        ctx.approach === 'growth' ? 'Increase automatic club funding.' : 'Narrow funding gaps.',
    },
    ctx.evidence,
    automatic(ctx, 'funding'),
  );
  db.prepare('INSERT OR IGNORE INTO league_funding_proposals VALUES(?,?,?,?)').run(
    ctx.leagueId,
    ctx.target,
    id,
    JSON.stringify(bases),
  );
}

function proposeSponsorships(
  db: DatabaseSync,
  ctx: ProposalContext,
  clubs: Record<string, unknown>[],
  bases: FundingChange[],
  now: number,
) {
  const year = economyYear(now);
  for (const club of clubs) {
    if (!club.cityId) continue;
    const teamId = String(club.teamId);
    const base = bases.find((b) => b.teamId === teamId)?.base;
    if (!base) continue;
    const cap = Math.min(ctx.policy.sponsorshipMax, Math.floor(base * cityEconomyPolicy.clubCap));
    const businesses = db
      .prepare("SELECT id FROM city_businesses WHERE city_id=? AND status='active' ORDER BY id")
      .all(String(club.cityId));
    for (const business of businesses) {
      const businessId = String(business.id);
      const amount = Math.min(cap, availableSponsorship(db, businessId, year));
      if (amount <= 0 || !sponsorshipFits(db, businessId, String(club.cityId), amount, year, cap))
        continue;
      const proposal: SponsorChange = { teamId, ordinal: Number(club.ordinal), businessId, amount };
      addDecision(
        db,
        ctx.leagueId,
        ctx.target,
        ctx.presidentId,
        'sponsorship',
        teamId,
        { ...proposal, reason: 'Support a local business partnership.' },
        ctx.evidence,
        automatic(ctx, 'sponsorship'),
      );
      break;
    }
  }
}

/** Capture once while the preceding season is active, before any target funding freezes. */
export function evaluatePresident(
  db: DatabaseSync,
  leagueId: string,
  seasonId: string,
  now: number,
) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='league_governance'").get()) return;
  const season = db
    .prepare(
      `SELECT s.number,s.rules,l.classification FROM seasons s JOIN leagues l ON l.id=s.league_id
    WHERE s.id=? AND s.league_id=? AND l.competition_kind='ordinary'`,
    )
    .get(seasonId, leagueId);
  if (!season) return;
  ensurePresident(db, leagueId);
  const president = db
    .prepare(
      `SELECT p.id,p.approach FROM league_president_appointments a
    JOIN league_presidents p ON p.id=a.president_id WHERE a.league_id=?`,
    )
    .get(leagueId);
  if (!president) return;
  const target = Number(season.number) + 1;
  const policy = governancePolicy(db, leagueId);
  const approach = president.approach as PresidentApproach;
  const ctx: ProposalContext = {
    leagueId,
    target,
    presidentId: String(president.id),
    approach,
    policy,
    evidence: { approach, policy, precedingSeason: seasonId, effectiveSeason: target },
  };
  if (policy.rulesEnabled && approach === 'experimental') {
    const draft = db
      .prepare('SELECT configuration FROM league_drafts WHERE league_id=?')
      .get(leagueId);
    const rules = draft
      ? (JSON.parse(String(draft.configuration)) as { rules: LeagueRules }).rules
      : (JSON.parse(String(season.rules)) as LeagueRules);
    proposeRule(db, ctx, rules, season.classification as LeagueClass);
  }
  const funding = policy.fundingEnabled && (approach === 'growth' || approach === 'balance');
  const sponsorship =
    policy.sponsorshipEnabled && policy.sponsorshipMax > 0 && approach !== 'traditional';
  if (!funding && !sponsorship) return;
  syncClubSeasons(db);
  const clubs = db
    .prepare(
      `SELECT o.team_id AS teamId,o.ordinal+1 AS ordinal,t.city_id AS cityId
    FROM club_season_ordinals o JOIN teams t ON t.id=o.team_id WHERE o.season_id=? ORDER BY o.team_id`,
    )
    .all(seasonId);
  const bases: FundingChange[] = clubs.flatMap((club) => {
    const teamId = String(club.teamId);
    const base = normalAutomaticBase(db, teamId, frontOfficePolicyRecord(db, teamId).quirks);
    if (
      base === null ||
      db
        .prepare('SELECT 1 FROM club_season_allocations WHERE team_id=? AND club_season_ordinal=?')
        .get(teamId, Number(club.ordinal))
    )
      return [];
    return [{ teamId, ordinal: Number(club.ordinal), base, adjustment: 0 }];
  });
  if (funding) proposeFunding(db, ctx, bases);
  if (sponsorship) proposeSponsorships(db, ctx, clubs, bases, now);
}

export function presidentRules(
  db: DatabaseSync,
  leagueId: string,
  target: number,
  rules: LeagueRules,
  classification: LeagueClass,
  commit = false,
) {
  const row = db
    .prepare(
      `SELECT d.* FROM league_decisions d JOIN league_president_appointments a
    ON a.league_id=d.league_id AND a.president_id=d.president_id
    WHERE d.league_id=? AND d.target_number=? AND d.category='rules' AND d.status='approved'`,
    )
    .get(leagueId, target);
  if (commit)
    db.prepare(
      `UPDATE league_decisions SET status='expired',receipt=?,revision=revision+1
      WHERE league_id=? AND target_number=? AND category='rules' AND status='pending'`,
    ).run(
      JSON.stringify({ reason: 'The season was published without approval.' }),
      leagueId,
      target,
    );
  if (commit)
    db.prepare(
      `UPDATE league_decisions SET status='superseded',receipt=?,revision=revision+1
      WHERE league_id=? AND target_number=? AND category='rules' AND status='approved'
        AND NOT EXISTS (SELECT 1 FROM league_president_appointments a
          WHERE a.league_id=league_decisions.league_id AND a.president_id=league_decisions.president_id)`,
    ).run(JSON.stringify({ reason: 'The president appointment changed.' }), leagueId, target);
  if (!row) return rules;
  const proposal = JSON.parse(String(row.proposal)) as {
    key: 'regularSeasonAutomaticRunner';
    current: boolean;
    proposed: boolean;
  };
  const policy = governancePolicy(db, leagueId);
  const valid =
    decisionPermitted(db, row) &&
    policy.rulesEnabled &&
    proposal.key === 'regularSeasonAutomaticRunner' &&
    rules[proposal.key] === proposal.current &&
    typeof proposal.proposed === 'boolean';
  const result = valid
    ? parseLeagueRules({ ...rules, [proposal.key]: proposal.proposed }, classification)
    : rules;
  if (commit) {
    db.prepare('UPDATE league_decisions SET status=?,receipt=?,revision=revision+1 WHERE id=?').run(
      valid ? 'applied' : 'superseded',
      JSON.stringify({
        reason: valid ? 'Applied to the new season.' : 'The draft or policy changed.',
      }),
      String(row.id),
    );
  }
  return result;
}

export function closeFundingDecisions(db: DatabaseSync, leagueId: string, target: number) {
  const rows = db
    .prepare(
      `SELECT id,category,proposal,status FROM league_decisions
    WHERE league_id=? AND target_number=? AND category IN ('funding','sponsorship')
      AND status IN ('pending','approved') ORDER BY category,subject`,
    )
    .all(leagueId, target);
  for (const row of rows) {
    if (row.status === 'pending') {
      finishDecision(db, String(row.id), 'expired', { reason: 'The allocation has frozen.' });
      continue;
    }
    if (row.category === 'funding') {
      const changes = (JSON.parse(String(row.proposal)) as { changes: FundingChange[] }).changes;
      const applied = changes.map((c) => ({
        teamId: c.teamId,
        adjustment: Number(
          db
            .prepare(
              `SELECT president_adjustment FROM club_season_allocations
          WHERE team_id=? AND club_season_ordinal=?`,
            )
            .get(c.teamId, c.ordinal)?.president_adjustment ?? 0,
        ),
      }));
      finishDecision(db, String(row.id), 'applied', { clubs: applied });
    } else
      finishDecision(db, String(row.id), 'superseded', {
        reason: 'The sponsorship was not allocated.',
      });
  }
}
