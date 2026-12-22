import { emergencyArsenal } from './emergency-arsenal.ts';
import type {
  AvailablePitcher,
  ExhibitionTeam,
  LineupPlayer,
  ThrowingHand,
} from '#models/exhibition';
import type { PitcherBattingTuning, SimulationTuning } from '#simulation/models/tuning';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';
import { fieldingLineup } from '#simulation/rules/assignments';

const emergencyArm = {
  fastball: 77,
  changeup: 64,
  movement: 3,
  command: -0.93,
  whiff: -1,
  delivery: -0.45,
  stamina: -0.55,
};
const familiarityContact = { zone: 0.062, chase: 0.044, prior: 0.35 };

export function emergencyPitcher(
  player: LineupPlayer,
  options: {
    readonly individualArsenal?: boolean;
    readonly throws?: ThrowingHand;
    readonly positionPlayerGroundBallTendency?: number;
  } = {},
): AvailablePitcher {
  const arm = boundedRating(player.fieldingProfile?.arm);
  const reads = boundedRating(player.traits?.reads);
  const hand =
    options.throws ?? ('throws' in player && player.throws === 'left' ? 'left' : 'right');
  if (player.twoWay?.role === 'pitcher')
    return {
      ...player,
      throws: hand,
      workloadRole: 'long',
      trainedPitcher: false,
      repertoire: player.twoWay.repertoire,
      pitchingProfile: player.twoWay.pitchingProfile,
    };
  return {
    ...player,
    throws: hand,
    workloadRole: 'long',
    trainedPitcher: false,
    repertoire: options.individualArsenal
      ? emergencyArsenal(player)
      : [
          { kind: 'fastball', velocity: emergencyArm.fastball + emergencyArm.movement * arm },
          { kind: 'changeup', velocity: emergencyArm.changeup + emergencyArm.movement * arm },
        ],
    pitchingProfile: {
      command: emergencyArm.command + 0.05 * reads,
      whiff: emergencyArm.whiff,
      delivery: emergencyArm.delivery,
      stamina: emergencyArm.stamina,
      ...(options.positionPlayerGroundBallTendency === undefined
        ? {}
        : { groundBallTendency: options.positionPlayerGroundBallTendency }),
    },
  };
}

export function pitcherBattingProfile(
  base: PitcherBattingTuning | undefined,
  player: LineupPlayer,
  emergencyRules: boolean,
  normal?: Pick<SimulationTuning, 'batter' | 'fairBall'>,
) {
  if (!base) return undefined;
  if (!emergencyRules) return player.position === 'P' ? base : undefined;
  if (!(player.trainedPitcher ?? player.position === 'P')) return undefined;
  const experience = Math.min(
    1,
    Math.max(0, player.pitcherBattingFamiliarity ?? familiarityContact.prior),
  );
  const difference = experience - familiarityContact.prior;
  const profile = {
    ...base,
    batting: {
      ...base.batting,
      zoneContactRate: base.batting.zoneContactRate + familiarityContact.zone * difference,
      chaseContactRate: base.batting.chaseContactRate + familiarityContact.chase * difference,
    },
  };
  if (player.twoWay?.role !== 'batter' || !normal) return profile;
  const scale = Number.isFinite(player.twoWay.penaltyScale)
    ? Math.max(0, Math.min(1, player.twoWay.penaltyScale))
    : 1;
  const blend = (ordinary: number, penalty: number) => ordinary + (penalty - ordinary) * scale;
  const batting = Object.fromEntries(
    Object.entries(profile.batting).map(([key, value]) => [
      key,
      blend(normal.batter[key as keyof typeof profile.batting], value),
    ]),
  ) as PitcherBattingTuning['batting'];
  const mix = ([outcome, weight]: PitcherBattingTuning['fairBall'][number]) =>
    [
      outcome,
      blend(normal.fairBall.find(([kind]) => kind === outcome)?.[1] ?? weight, weight),
    ] as const;
  const [first, ...rest] = profile.fairBall;
  const fairBall: PitcherBattingTuning['fairBall'] = [mix(first), ...rest.map(mix)];
  return {
    ...profile,
    batting,
    fairBall,
    zoneRateBoost: profile.zoneRateBoost * scale,
    buntAttemptScale: blend(1, profile.buntAttemptScale),
  };
}

export function emergencyDefense(team: ExhibitionTeam): ExhibitionTeam {
  const adjusted = new Map(
    fieldingLineup(team)
      .filter(({ unfamiliarPosition }) => unfamiliarPosition)
      .map((player) => [player.id, adjustFielder(player)]),
  );
  if (!adjusted.size) return team;
  const update = <
    T extends {
      id: string;
      traits?: LineupPlayer['traits'];
      fieldingProfile?: LineupPlayer['fieldingProfile'];
    },
  >(
    player: T,
  ): T => {
    const fielding = adjusted.get(player.id);
    return fielding
      ? { ...player, traits: fielding.traits, fieldingProfile: fielding.fieldingProfile }
      : player;
  };
  return {
    ...team,
    lineup: team.lineup.map(update),
    ...(team.available && {
      available: {
        bench: team.available.bench.map(update),
        relief: team.available.relief.map(update),
      },
    }),
  };
}

function adjustFielder(player: LineupPlayer): LineupPlayer {
  if (!player.unfamiliarPosition || player.position === 'DH' || player.position === 'P')
    return player;
  const { traits, fieldingProfile, position } = player;
  const reads = boundedRating(traits?.reads);
  const speed = boundedRating(traits?.speed);
  const outfield = position === 'LF' || position === 'CF' || position === 'RF';
  const catcher = position === 'C';
  const scale = fieldingPenaltyScale(player);
  return {
    ...player,
    traits: {
      ...traits,
      speed: boundedRating(speed - scale * (outfield ? 0.68 - 0.1 * reads : 0.21)),
      reads: boundedRating(reads - 0.54 * scale + 0.1 * speed * scale),
    },
    fieldingProfile: {
      ...fieldingProfile,
      handling: boundedRating(
        boundedRating(fieldingProfile?.handling) - scale * (catcher ? 0.5 : 0.37),
      ),
      arm: boundedRating(boundedRating(fieldingProfile?.arm) - scale * (catcher ? 0.64 : 0.19)),
      exchange: boundedRating(
        boundedRating(fieldingProfile?.exchange) - scale * (outfield ? 0.27 : 0.64),
      ),
    },
  };
}

function fieldingPenaltyScale(player: LineupPlayer) {
  return player.twoWay?.role === 'batter' && Number.isFinite(player.twoWay.penaltyScale)
    ? Math.max(0, Math.min(1, player.twoWay.penaltyScale))
    : 1;
}
