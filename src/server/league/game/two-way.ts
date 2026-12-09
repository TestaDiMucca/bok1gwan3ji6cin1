import type { AvailablePitcher, LineupPlayer } from '#models/exhibition';

export function twoWayReserves(
  bench: readonly LineupPlayer[],
  relief: readonly AvailablePitcher[],
  recent: ReadonlyMap<string, number>,
) {
  const batters = bench.filter(
    (player) => !(player.twoWay?.role === 'batter' && player.trainedPitcher),
  );
  const pitchers = relief.filter(
    (player) => !(player.twoWay?.role === 'pitcher' && player.trainedPitcher === false),
  );
  const extraPitchers = batters.flatMap((player): AvailablePitcher[] => {
    if (player.twoWay?.role !== 'pitcher') return [];
    return [
      {
        ...player,
        throws: 'throws' in player && player.throws === 'left' ? 'left' : 'right',
        trainedPitcher: false,
        workloadRole: 'long',
        recentPitches: recent.get(player.id) ?? 0,
        repertoire: player.twoWay.repertoire,
        pitchingProfile: player.twoWay.pitchingProfile,
      },
    ];
  });
  const extraBatters = pitchers.flatMap((player): LineupPlayer[] => {
    if (player.twoWay?.role !== 'batter' || player.rotationProtected) return [];
    const { position, battingProfile, bats } = player.twoWay;
    return [
      {
        ...player,
        position,
        bats,
        battingProfile,
        trainedPitcher: true,
        trainedPositions: position === 'DH' ? [] : [position],
        unfamiliarPosition: position === 'DH' ? undefined : true,
      },
    ];
  });
  return { bench: [...batters, ...extraBatters], relief: [...pitchers, ...extraPitchers] };
}
