import type { DatabaseSync } from 'node:sqlite';
import type { GameResult } from '#models/game-result';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import { readSeasonManager } from '#server/baseball/league/managers/assignments';
import { playerLink, publishHeadline, publicHeadlinePlayerName } from './headlines.ts';
import type { GameHeadlineBase } from './game-milestones.ts';

type Bases = Readonly<Record<'away' | 'home', GameHeadlineBase>>;

export function clubhouseHeadlines(
  db: DatabaseSync,
  gameId: string,
  result: GameResult,
  inputs: string,
  bases: Bases,
) {
  const frozen = JSON.parse(inputs) as FrozenGame;
  for (const event of result.ejections ?? []) {
    const person = publicHeadlinePlayerName(db, event.playerId);
    if (person)
      publishHeadline(db, {
        ...bases[event.side],
        id: gameId + ':ejection:' + event.playerId,
        kind: 'ejection',
        values: { person },
        subject: playerLink(event.playerId, person),
        links: bases[event.side].links,
      });
  }
  for (const event of result.managerEjections ?? []) {
    const manager = readSeasonManager(db, bases[event.side].seasonId, bases[event.side].teamId);
    if (manager?.id === event.managerId)
      publishHeadline(db, {
        ...bases[event.side],
        id: gameId + ':manager-ejection:' + event.managerId,
        kind: 'ejection',
        values: { person: manager.name },
        subject: { label: manager.name, path: '/managers/' + encodeURIComponent(manager.id) },
        links: bases[event.side].links,
      });
  }
  managerDecisionHeadlines(db, gameId, result, frozen, bases);
}

function managerDecisionHeadlines(
  db: DatabaseSync,
  gameId: string,
  result: GameResult,
  frozen: FrozenGame,
  bases: Bases,
) {
  for (const side of ['away', 'home'] as const) {
    if (result.forfeit?.stage === 'pregame') continue;
    const base = bases[side];
    const team = frozen.fixture?.[side];
    if (!team) continue;
    if (frozen.analysis?.[side].regrouped && team.managerStrategy?.managerId)
      regroupingHeadline(db, gameId, side, base, team.managerStrategy.managerId);
    if (!team.managerStrategy?.managerId || !team.managerStrategy.plan.completedGames) continue;
    benchHeadlines(db, gameId, side, base, team);
  }
}

function benchHeadlines(
  db: DatabaseSync,
  gameId: string,
  side: 'away' | 'home',
  base: GameHeadlineBase,
  team: FrozenGame['fixture']['home'],
) {
  for (const change of team.openingChanges ?? []) {
    if (change.reason !== 'performance' || !change.replaces) continue;
    const active =
      change.position === 'P'
        ? team.startingPitcher.id === change.player.id
        : team.lineup.some((p) => p.id === change.player.id && p.position === change.position);
    if (!active) continue;
    const player = publicHeadlinePlayerName(db, change.replaces.id);
    const replacement = publicHeadlinePlayerName(db, change.player.id);
    if (!player || !replacement) continue;
    publishHeadline(db, {
      ...base,
      id: [gameId, 'performance-bench', side, change.replaces.id].join(':'),
      kind: 'performanceBench',
      values: { player, replacement, role: change.position === 'P' ? 'rotation' : 'lineup' },
      subject: playerLink(change.replaces.id, player),
      links: [playerLink(change.player.id, replacement), ...base.links],
    });
  }
}

function regroupingHeadline(
  db: DatabaseSync,
  gameId: string,
  side: 'away' | 'home',
  base: GameHeadlineBase,
  managerId: string,
) {
  const manager = readSeasonManager(db, base.seasonId, base.teamId);
  if (manager?.id !== managerId) return;
  publishHeadline(db, {
    ...base,
    id: gameId + ':regrouping:' + side,
    kind: 'regrouping',
    values: { manager: manager.name },
    links: [
      { label: manager.name, path: '/managers/' + encodeURIComponent(manager.id) },
      ...base.links,
    ],
  });
}
