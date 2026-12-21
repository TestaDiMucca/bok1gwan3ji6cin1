import { readSeasonAppearanceForms } from './season-appearances.ts';
import { rollIndifferent } from '#simulation/differentiation/doldrums';
import type { DoldrumsTuning } from '#data/differentiation/doldrums-tuning';
import { evaluateTeamCold } from '#simulation/differentiation/manager-form';
import { managerCohesionFit } from '#simulation/differentiation/expanded-form';
import { enforcedStrength } from '#simulation/differentiation/enforcer';
import type { NewQuirkTuning } from '#data/differentiation/new-quirk-tuning';
import type { ManagerQuirk } from '#models/manager-quirks';
import { neutralManagerTraits } from '#models/league/manager';
import type { DatabaseSync } from 'node:sqlite';
import type {
  DifferentiationSwitches,
  SubjectForm,
  TemporaryModifier,
} from '#models/differentiation';
import type { ExhibitionTeam, Player } from '#models/exhibition';
import type { BatterProfile, PitcherProfile } from '#models/player-profile';
import type { LineupWorkload } from '#simulation/models/lineup-policy';
import {
  pregameForm,
  jealousyModifiers,
  type PerformanceSample,
} from '#simulation/differentiation/review';
import { quirkStrength } from '#simulation/differentiation/quirks';
import { readSeasonManager } from '#server/baseball/league/managers/assignments';
import { managerPersonalityTuning } from '#data/simulation/managers/personalities';
import { differentiationPolicy } from '#data/differentiation/policy';
import { managerPepTalk } from '#simulation/decisions/managers/personalities/policy';
import type { StrategyPolicy } from '#models/league/manager-strategy';
import { recentPerformanceSamples, teamPerformanceSample } from './recent-performance.ts';
import { rosterCohesion } from '#server/baseball/cohesion/compatibility';
import { cohesionPolicy } from '#data/cohesion/policy';
import type { CohesionFit } from '#models/cohesion';

export interface ClubAnalysis {
  readonly regrouped?: boolean;
  readonly cohesion?: {
    readonly version: string;
    readonly recoveryInnings: number;
    readonly individuals: Readonly<Record<string, CohesionFit>>;
  };
  readonly teamStreak?: { readonly winning: boolean; readonly games: number };
  readonly callupForms?: Readonly<
    Record<string, { readonly key: string; readonly modifier: TemporaryModifier }>
  >;
  readonly seasonId: string;
  readonly clubId: string;
  readonly subjects: Readonly<Record<string, SubjectForm>>;
  readonly samples: Readonly<Record<string, PerformanceSample>>;
  readonly starts: Readonly<Record<string, number>>;
  readonly recommendations: readonly string[];
  readonly pepTalkCooldown: number;
}

/** All statistical observations come from committed finals; history reads are bounded. */
export function readClubAnalysis(
  db: DatabaseSync,
  clubId: string,
  seasonId: string,
  workload?: LineupWorkload,
): ClubAnalysis {
  const saved = db
    .prepare(
      `SELECT review FROM game_club_reviews WHERE club_id=? AND season_id=? ORDER BY rowid DESC LIMIT 1`,
    )
    .get(clubId, seasonId)?.review;
  const previous = saved ? (JSON.parse(String(saved)) as ClubAnalysis) : undefined;
  const streak = previous?.teamStreak
    ? undefined
    : db
        .prepare('SELECT winning,streak FROM stats_team_form WHERE season_id=? AND team_id=?')
        .get(seasonId, clubId);
  const callupForms = Object.fromEntries(
    db
      .prepare(
        'SELECT player_id,operation_key,modifier FROM manager_callup_forms WHERE team_id=? AND season_id=?',
      )
      .all(clubId, seasonId)
      .map((row) => [
        String(row.player_id),
        {
          key: String(row.operation_key),
          modifier: JSON.parse(String(row.modifier)) as TemporaryModifier,
        },
      ]),
  );
  return {
    seasonId,
    clubId,
    subjects: previous?.subjects ?? readSeasonAppearanceForms(db, clubId, seasonId),
    samples: recentPerformanceSamples(db, clubId, seasonId),
    starts: Object.fromEntries(
      [...(workload?.recent ?? [])].map(([id, value]) => [id, value.consecutiveStarts]),
    ),
    recommendations: previous?.recommendations ?? [],
    pepTalkCooldown: previous?.pepTalkCooldown ?? 0,
    teamStreak:
      previous?.teamStreak ??
      (streak && Number(streak.streak) > 0
        ? { winning: Boolean(streak.winning), games: Number(streak.streak) }
        : undefined),
    callupForms,
  };
}

export function freezeClubAnalysis(
  db: DatabaseSync,
  team: ExhibitionTeam,
  input: ClubAnalysis,
  seed: number,
  switches: DifferentiationSwitches,
  managerPolicy?: StrategyPolicy,
  excludedFromCohesion?: ReadonlySet<string>,
  expanded?: NewQuirkTuning,
  doldrums?: DoldrumsTuning,
) {
  const manager = readSeasonManager(db, input.seasonId, team.id);
  const managerQuirks = switches.quirks ? manager?.quirks : undefined;
  const unique = clubPlayers(team);
  const cohesionPlayers = enforceCohesion(unique, managerQuirks, Boolean(expanded));
  const rawCohesion = freezeCohesion(
    db,
    input,
    cohesionPlayers,
    switches,
    excludedFromCohesion,
    expanded,
  );
  const cohesion = adjustCohesion(rawCohesion, managerQuirks, expanded);
  const jealousy = switches.quirks
    ? jealousyModifiers(unique, input.samples, differentiationPolicy)
    : {};
  const poorForm =
    Object.values(input.samples).filter(
      ({ opportunities, production, expected }) =>
        opportunities >= 20 && production < expected - 0.05,
    ).length >= 5;
  const gameEffects = managerPolicy?.game;
  const talk =
    switches.modifiers && (switches.quirks || gameEffects)
      ? managerPepTalk({
          quirks: managerQuirks,
          leadership: gameEffects?.leadership,
          leadershipResponse: gameEffects?.leadershipResponse,
          maximumLeadershipResponseBias: gameEffects?.maximumLeadershipResponseBias,
          poorForm,
          cooldownEligible: input.pepTalkCooldown === 0,
          players: unique,
          seed,
          key: team.id,
          policy: managerPersonalityTuning,
        })
      : [];
  const subjects = {
    ...input.subjects,
    ...Object.fromEntries(
      unique.map((player) => [
        player.id,
        freezePlayerForm(player, input, seed, switches, jealousy[player.id]),
      ]),
    ),
  };
  const callupForms =
    switches.modifiers && managerPolicy?.tuning.form ? input.callupForms : undefined;
  applyCallupForms(subjects, callupForms);
  subjects.team = switches.modifiers
    ? pregameForm(
        seed,
        team.id,
        input.subjects.team,
        teamPerformanceSample(input.samples),
        undefined,
        differentiationPolicy,
      )
    : { modifiers: [], cooldown: 0, appearances: 0 };
  const beforeManagerForm = subjects.team;
  subjects.team = evaluateManagerForm(
    subjects.team,
    manager,
    managerPolicy,
    switches,
    seed,
    team.id,
    switches.quirks ? manager?.quirks : undefined,
    expanded,
    doldrums,
  );
  applyDoldrums(subjects, unique, team, seed, switches, doldrums);
  const apply = <T extends Player>(player: T): T => {
    const frozen = freezePlayer(
      player,
      input,
      subjects,
      switches,
      talk.find(({ playerId }) => playerId === player.id)?.magnitude,
    );
    const delta =
      expanded && rawCohesion?.individuals[player.id]
        ? (cohesion?.individuals[player.id]?.fit ?? 0) - rawCohesion.individuals[player.id].fit
        : 0;
    return delta
      ? {
          ...frozen,
          modifiers: [
            ...(frozen.modifiers ?? []),
            {
              source: 'manager',
              kind: delta > 0 ? 'hot' : 'cold',
              magnitude: Math.abs(delta) * 0.08,
              remainingInnings: 100,
            },
          ],
        }
      : frozen;
  };
  const club: ExhibitionTeam = {
    ...team,
    managerQuirks,
    managerPersonalityPolicy: managerPersonalityTuning,
    modifiers: subjects.team.modifiers,
    lineup: team.lineup.map(apply),
    startingPitcher: apply(team.startingPitcher),
    ...(team.available && {
      available: {
        bench: team.available.bench.map(apply),
        relief: team.available.relief.map(apply),
      },
    }),
  };
  return {
    club,
    analysis: {
      ...input,
      regrouped:
        beforeManagerForm.modifiers.some(({ kind }) => kind === 'cold' || kind === 'doldrums') &&
        !subjects.team.modifiers.some(({ kind }) => kind === 'cold' || kind === 'doldrums'),
      cohesion,
      subjects,
      callupForms,
      pepTalkCooldown: talk.length ? 45 : input.pepTalkCooldown,
    },
  };
}

function enforceCohesion(
  players: Player[],
  managerQuirks: readonly ManagerQuirk[] | undefined,
  enabled: boolean,
) {
  if (!enabled || !managerQuirks?.some((q) => q.key === 'enforcer' && q.strength > 0))
    return players;
  return players.map((player) => ({
    ...player,
    quirks: player.quirks?.filter(
      (q) => q.key !== 'toxic' || enforcedStrength(player, 'toxic', { managerQuirks }) > 0,
    ),
  }));
}

function adjustCohesion(
  raw: ClubAnalysis['cohesion'],
  quirks: readonly ManagerQuirk[] | undefined,
  expanded?: NewQuirkTuning,
): ClubAnalysis['cohesion'] {
  if (!raw || !expanded) return raw;
  return {
    ...raw,
    individuals: Object.fromEntries(
      Object.entries(raw.individuals).map(([id, fit]) => [
        id,
        { ...fit, fit: managerCohesionFit(fit.fit, quirks, expanded) },
      ]),
    ),
  };
}

function freezeCohesion(
  db: DatabaseSync,
  input: ClubAnalysis,
  players: readonly Player[],
  switches: DifferentiationSwitches,
  excluded?: ReadonlySet<string>,
  expanded?: NewQuirkTuning,
): ClubAnalysis['cohesion'] {
  if (!switches.modifiers || !switches.quirks) return undefined;
  const ordinary = db
    .prepare(
      `SELECT 1 FROM seasons s JOIN leagues l ON l.id=s.league_id
     WHERE s.id=? AND l.competition_kind='ordinary'`,
    )
    .get(input.seasonId);
  if (!ordinary) return undefined;
  const estimate = rosterCohesion(
    players
      .filter(({ id }) => !excluded?.has(id))
      .map((player) => ({ ...player, sample: input.samples[player.id] })),
    expanded,
  );
  return {
    version: estimate.version,
    individuals: estimate.individuals,
    recoveryInnings: cohesionPolicy.recoveryInnings,
  };
}

function applyDoldrums(
  subjects: Record<string, SubjectForm>,
  players: readonly Player[],
  team: ExhibitionTeam,
  seed: number,
  switches: DifferentiationSwitches,
  tuning?: DoldrumsTuning,
) {
  if (!tuning || !switches.modifiers) return;
  if (!subjects.team.modifiers.some(({ kind }) => kind === 'doldrums')) return;
  for (const player of players) {
    const subject = switches.quirks ? player : { ...player, quirks: [] };
    const effect = rollIndifferent(subject, team.classification, seed, tuning);
    if (!effect) continue;
    const form = subjects[player.id];
    subjects[player.id] = { ...form, modifiers: [...form.modifiers, effect] };
  }
}

function evaluateManagerForm(
  state: SubjectForm,
  manager: ReturnType<typeof readSeasonManager>,
  policy: StrategyPolicy | undefined,
  switches: DifferentiationSwitches,
  seed: number,
  teamId: string,
  quirks?:
    | import('#models/manager-quirks').ManagerQuirk[]
    | readonly import('#models/manager-quirks').ManagerQuirk[],
  expanded?: NewQuirkTuning,
  doldrums?: DoldrumsTuning,
): SubjectForm {
  if (!switches.modifiers || !manager || !policy?.tuning.form) return state;
  return evaluateTeamCold(
    state,
    manager.traits ?? neutralManagerTraits,
    seed,
    teamId,
    policy.tuning.form,
    quirks,
    expanded,
    Boolean(doldrums),
  );
}

function applyCallupForms(
  subjects: Record<string, SubjectForm>,
  forms: ClubAnalysis['callupForms'],
) {
  for (const [id, { modifier }] of Object.entries(forms ?? {})) {
    const state = subjects[id] ?? { modifiers: [], cooldown: 0, appearances: 0 };
    subjects[id] = {
      ...state,
      modifiers: [
        ...state.modifiers.filter(({ kind }) => kind !== 'hot' && kind !== 'cold'),
        modifier,
      ],
    };
  }
}

export function clubPlayers(team: ExhibitionTeam): Player[] {
  return [
    ...new Map(
      [
        ...team.lineup,
        team.startingPitcher,
        ...(team.available?.bench ?? []),
        ...(team.available?.relief ?? []),
      ].map((player) => [player.id, player]),
    ).values(),
  ];
}

function freezePlayerForm(
  player: Player,
  input: ClubAnalysis,
  seed: number,
  switches: DifferentiationSwitches,
  jealous?: TemporaryModifier,
): SubjectForm {
  const previous = input.subjects[player.id];
  const sample = adjustedSample(player, input.samples[player.id]);
  let state = switches.modifiers
    ? pregameForm(
        seed,
        player.id,
        previous,
        sample,
        switches.quirks ? player : { ...player, quirks: [] },
        differentiationPolicy,
      )
    : { modifiers: [], cooldown: previous?.cooldown ?? 0, appearances: previous?.appearances ?? 0 };
  if (switches.modifiers && jealous)
    state = {
      ...state,
      modifiers: [...state.modifiers.filter(({ kind }) => kind !== 'aggressive'), jealous],
    };
  return state;
}

function adjustedSample(player: Player, sample?: PerformanceSample): PerformanceSample | undefined {
  if (!sample || sample.role === 'pitcher') return sample;
  const profile =
    'battingProfile' in player ? (player.battingProfile as { contact?: number }) : undefined;
  return { ...sample, expected: sample.expected + (profile?.contact ?? 0) * 0.04 };
}

function freezePlayer<T extends Player>(
  player: T,
  input: ClubAnalysis,
  subjects: Readonly<Record<string, SubjectForm>>,
  switches: DifferentiationSwitches,
  pepMagnitude?: number,
): T {
  const strength = switches.quirks ? quirkStrength(player, 'fullTwp') : 0;
  const twoWay =
    player.twoWay?.role === 'batter'
      ? { ...player.twoWay, penaltyScale: player.twoWay.penaltyScale * (1 - strength) }
      : player.twoWay;
  const sample = adjustedSample(player, input.samples[player.id]);
  const paced = patientPacing(player, switches.quirks ? quirkStrength(player, 'patient') : 0);
  return {
    ...paced,
    twoWay,
    pepTalk:
      pepMagnitude === undefined ? undefined : { magnitude: pepMagnitude, remainingInnings: 4 },
    quirks: switches.quirks ? player.quirks : undefined,
    modifiers: subjects[player.id]?.modifiers,
    seasonAppearances: subjects[player.id]?.appearances,
    recentProduction: credibleProduction(sample),
  };
}

function patientPacing<T extends Player>(player: T, strength: number): T {
  if (!strength) return player;
  const batting =
    'battingProfile' in player ? (player.battingProfile as BatterProfile | undefined) : undefined;
  const pitching =
    'pitchingProfile' in player
      ? (player.pitchingProfile as PitcherProfile | undefined)
      : undefined;
  return {
    ...player,
    battingProfile: {
      ...batting,
      boxSetup: Math.min(1.25, (batting?.boxSetup ?? 1) * (1 + 0.08 * strength)),
    },
    ...(pitching && {
      pitchingProfile: {
        ...pitching,
        pitchPace: Math.min(2, (pitching.pitchPace ?? 1) * (1 + 0.08 * strength)),
      },
    }),
  };
}

function credibleProduction(sample?: PerformanceSample) {
  if (!sample || sample.opportunities < differentiationPolicy.minimumOpportunities)
    return undefined;
  return (
    ((sample.production - sample.expected) * sample.opportunities) / (sample.opportunities + 40)
  );
}
