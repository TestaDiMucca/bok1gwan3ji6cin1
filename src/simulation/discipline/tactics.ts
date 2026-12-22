import { randomFor } from '#helpers/generation/selection';
import type { FrozenDiscipline, Tactic, TacticUse } from '#models/discipline';
import type { BattingSide } from '#models/game-result';

export function tacticAdjustment(
  frozen: FrozenDiscipline | undefined,
  seed: number,
  sequence: number,
  appearance: number,
  side: BattingSide,
  batterId: string,
  pitcherId: string,
  coordinatorPresent = true,
) {
  if (!frozen)
    return {
      recognition: 0,
      movement: 0,
      stamina: 0,
      contact: 0,
      power: 0,
      uses: [] as TacticUse[],
    };
  const { policy } = frozen;
  const uses: TacticUse[] = [];
  const amounts: Partial<Record<Tactic, number>> = {};
  let batterPeds = 0;
  let pitcherPeds = 0;
  const attempt = (id: string, tactic: Tactic, club: BattingSide, managerId?: string) => {
    const player = frozen.players[id];
    if (!player?.tactics.includes(tactic)) return;
    const checked = player.checked.includes(tactic);
    // PED use is a sustained game state. Other tactics use a separate pitch draw.
    const key =
      tactic === 'peds'
        ? 'game'
        : tactic === 'signStealing'
          ? `pa/${appearance}`
          : String(sequence);
    const chance =
      policy.use[tactic] *
      player.repeatFactor *
      (player.cooldown?.[tactic] ?? 1) *
      (managerId ? policy.coordinationMultiplier : 1);
    if (randomFor(seed, `discipline/use/${key}/${id}/${tactic}`)() >= chance) return;
    const coordinatorChecked = Boolean(managerId && frozen.managers[club]?.checked);
    const amount = policy.effect[tactic] * (checked || coordinatorChecked ? 0.5 : 1);
    if (tactic === 'peds') {
      if (club === side) batterPeds = amount;
      else pitcherPeds = amount;
    } else amounts[tactic] = amount;
    uses.push({
      actorId: id,
      tactic,
      side: club,
      checked,
      ...(managerId && { managerId, coordinatorChecked: frozen.managers[club]?.checked }),
    });
  };
  const manager = frozen.managers[side];
  attempt(
    batterId,
    'signStealing',
    side,
    coordinatorPresent && manager?.encourages ? manager.id : undefined,
  );
  attempt(batterId, 'pineTar', side);
  attempt(batterId, 'batDoctoring', side);
  attempt(batterId, 'peds', side);
  const defense = side === 'away' ? 'home' : 'away';
  attempt(pitcherId, 'spitball', defense);
  attempt(pitcherId, 'peds', defense);
  // Each skill has its own cap. A recorded use survives a capped benefit.
  const cap = (value: number) => Math.min(policy.cap, value);
  return {
    recognition: cap(amounts.signStealing ?? 0),
    movement: cap(amounts.spitball ?? 0),
    stamina: cap(pitcherPeds),
    contact: cap(amounts.pineTar ?? 0),
    power: cap((amounts.batDoctoring ?? 0) + batterPeds),
    uses,
  };
}
