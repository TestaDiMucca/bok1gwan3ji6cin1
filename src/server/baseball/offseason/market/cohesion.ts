import type { DatabaseSync } from 'node:sqlite';
import { cohesionFit } from '#server/baseball/cohesion/compatibility';
import { cohesionPolicy } from '#data/cohesion/policy';
import { ordinarySeason, readCohesionRoster } from '#server/baseball/cohesion/roster';
import { recentPerformanceSamples } from '#server/baseball/league/analysis/recent-performance';
import type { Candidate, ClubData } from './models.ts';
import { newQuirkTuning } from '#data/differentiation/new-quirk-tuning';

/** Cache ordinary-club observations for this capture only. */
export function marketCohesionCapture(db: DatabaseSync) {
  const samples = new Map<string, ReturnType<typeof recentPerformanceSamples>>();
  function readSamples(teamId: string) {
    if (!samples.has(teamId)) {
      const season = ordinarySeason(db, teamId);
      samples.set(teamId, season ? recentPerformanceSamples(db, teamId, season) : {});
    }
    return samples.get(teamId)!;
  }
  return (
    tick: number,
    teamId: string,
    seasonId: string,
    candidates: readonly string[],
    enforcer = false,
  ): ClubData['cohesion'] => {
    if (!ordinarySeason(db, teamId, seasonId)) return undefined;
    const suppressToxic = (
      quirks: readonly import('#models/differentiation').PlayerQuirk[] | undefined,
    ) => (enforcer ? quirks?.filter((q) => q.key !== 'toxic') : quirks);
    const roster = readCohesionRoster(db, teamId, seasonId).map((p) => ({
      ...p,
      quirks: suppressToxic(p.quirks),
    }));
    const rows = db
      .prepare(
        `SELECT player_id,last_team_id,base FROM offseason_tick_players
       WHERE tick_id=? AND player_id IN (SELECT value FROM json_each(?))`,
      )
      .all(tick, JSON.stringify(candidates));
    const fits: NonNullable<ClubData['cohesion']>['fits'] = Object.fromEntries(
      rows.map((row) => {
        const id = String(row.player_id);
        const base = JSON.parse(String(row.base)) as import('#models/exhibition').Player;
        const sample = row.last_team_id ? readSamples(String(row.last_team_id))[id] : undefined;
        return [
          id,
          cohesionFit(
            { id, interests: base.interests, quirks: suppressToxic(base.quirks), sample },
            roster,
            newQuirkTuning,
          ),
        ];
      }),
    );
    return {
      version: cohesionPolicy.version,
      marketShare: cohesionPolicy.marketShare,
      roster,
      fits,
    };
  };
}

export function candidateCohesion(
  snapshot: Candidate['snapshot'],
  data: ClubData,
): Candidate['cohesion'] {
  const frozen = data.cohesion;
  const components = frozen?.fits[snapshot.playerId];
  return frozen && components
    ? { version: frozen.version, marketShare: frozen.marketShare, components }
    : undefined;
}

export function cohesionRankingShare(candidate: Pick<Candidate, 'cohesion'>, data: ClubData) {
  const strength = data.effectiveFrontOffice?.cohesionPreference ?? 0;
  return candidate.cohesion
    ? candidate.cohesion.marketShare * strength * candidate.cohesion.components.fit
    : 0;
}

export function cohesionRenewalFit(
  fit: number,
  candidate: Pick<Candidate, 'cohesion'>,
  data: ClubData,
) {
  return Math.max(0, Math.min(1, fit + cohesionRankingShare(candidate, data)));
}
