import type { ExhibitionFixture } from '#models/exhibition';
import type { GameResult } from '#models/game-result';
import type { UmpireArgument, UmpireCall } from '#models/umpire';
import type { GameFrame } from '#simulation/models/game-frame';
import type { UmpirePolicy } from '#simulation/models/umpire-policy';
import { umpireObservations } from './observations.ts';

export function createUmpireAudit(fixture: ExhibitionFixture, policy?: UmpirePolicy) {
  const umpire = fixture.umpire;
  const enabled = Boolean(umpire && policy);
  const observations =
    umpire?.crewId && policy
      ? umpireObservations(umpire.observedZone, policy.edgeWidth)
      : undefined;
  const calls: UmpireCall[] = [];
  const argumentsLog: UmpireArgument[] = [];
  const result = (value: GameResult): GameResult =>
    enabled ? { ...value, umpireCalls: calls, umpireArguments: argumentsLog } : value;
  return {
    argumentsLog,
    current: () =>
      umpire && observations ? { ...umpire, observedZone: observations.zone() } : umpire,
    record(call?: UmpireCall) {
      if (!call) return;
      calls.push(call);
      observations?.observe(call);
    },
    result,
    frame: (frame: GameFrame): GameFrame =>
      frame.result ? { ...frame, result: result(frame.result) } : frame,
  };
}
