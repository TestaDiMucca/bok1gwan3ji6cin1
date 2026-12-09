import type {
  AvailablePitcher,
  ExhibitionTeam,
  LineupPlayer,
  ThrowingHand,
} from '#models/exhibition';
import type { PitcherBattingTuning } from '#simulation/models/tuning';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';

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

export function emergencyPitcher(player: LineupPlayer, throws?: ThrowingHand): AvailablePitcher {
  const arm = boundedRating(player.fieldingProfile?.arm);
  const reads = boundedRating(player.traits?.reads);
  const hand = throws ?? ('throws' in player && player.throws === 'left' ? 'left' : 'right');
  return {
    ...player,
    throws: hand,
    workloadRole: 'long',
    trainedPitcher: false,
    repertoire: [
      { kind: 'fastball', velocity: emergencyArm.fastball + emergencyArm.movement * arm },
      { kind: 'changeup', velocity: emergencyArm.changeup + emergencyArm.movement * arm },
    ],
    pitchingProfile: {
      command: emergencyArm.command + 0.05 * reads,
      whiff: emergencyArm.whiff,
      delivery: emergencyArm.delivery,
      stamina: emergencyArm.stamina,
    },
  };
}

export function pitcherBattingProfile(
  base: PitcherBattingTuning | undefined,
  player: LineupPlayer,
  emergencyRules: boolean,
) {
  if (!base) return undefined;
  if (!emergencyRules) return player.position === 'P' ? base : undefined;
  if (!(player.trainedPitcher ?? player.position === 'P')) return undefined;
  const experience = Math.min(
    1,
    Math.max(0, player.pitcherBattingFamiliarity ?? familiarityContact.prior),
  );
  const difference = experience - familiarityContact.prior;
  return {
    ...base,
    batting: {
      ...base.batting,
      zoneContactRate: base.batting.zoneContactRate + familiarityContact.zone * difference,
      chaseContactRate: base.batting.chaseContactRate + familiarityContact.chase * difference,
    },
  };
}

export function emergencyDefense(team: ExhibitionTeam): ExhibitionTeam {
  if (!team.lineup.some(({ unfamiliarPosition }) => unfamiliarPosition)) return team;
  return { ...team, lineup: team.lineup.map(adjustFielder) };
}

function adjustFielder(player: LineupPlayer): LineupPlayer {
  if (!player.unfamiliarPosition || player.position === 'DH' || player.position === 'P')
    return player;
  const { traits, fieldingProfile, position } = player;
  const reads = boundedRating(traits?.reads);
  const speed = boundedRating(traits?.speed);
  const outfield = position === 'LF' || position === 'CF' || position === 'RF';
  const catcher = position === 'C';
  return {
    ...player,
    traits: {
      ...traits,
      speed: boundedRating(speed - (outfield ? 0.68 - 0.1 * reads : 0.21)),
      reads: boundedRating(reads - 0.54 + 0.1 * speed),
    },
    fieldingProfile: {
      ...fieldingProfile,
      handling: boundedRating(boundedRating(fieldingProfile?.handling) - (catcher ? 0.5 : 0.37)),
      arm: boundedRating(boundedRating(fieldingProfile?.arm) - (catcher ? 0.64 : 0.19)),
      exchange: boundedRating(boundedRating(fieldingProfile?.exchange) - (outfield ? 0.27 : 0.64)),
    },
  };
}
