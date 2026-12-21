import type { ExhibitionTeam } from '#models/exhibition';
import type {
  BattingSide,
  GameEvent,
  GameResult,
  PitcherBoxDetails,
  PitchingLine,
  TeamBoxScore,
} from '#models/game-result';
type Mark = (id: string, position?: string) => void;

export function participation(
  box: TeamBoxScore,
  club: ExhibitionTeam,
  result: GameResult | undefined,
  side: BattingSide,
  engine: number,
  events: readonly GameEvent[],
) {
  const players = new Map<string, Set<string>>();
  const mark = (id: string, position?: string) => {
    const roles = players.get(id) ?? new Set<string>();
    if (position) roles.add(position);
    players.set(id, roles);
  };
  markBatters(box, mark);
  markPitchers(box, club, mark);
  markEntries(result, side, mark);
  markRunners(result, side, mark);
  markDefenders(box, club, side, engine, events, mark);
  markBattingRoles(box, club, players, mark);
  return players;
}

function markBatters(box: TeamBoxScore, mark: Mark) {
  for (const line of box.batting) {
    const details = box.details?.batting[line.playerId];
    if (
      line.atBats + line.walks + line.strikeouts + line.runs + line.hits > 0 ||
      (details?.plateAppearances ?? 0) > 0
    )
      mark(line.playerId);
  }
}

function markPitchers(box: TeamBoxScore, club: ExhibitionTeam, mark: Mark) {
  for (const line of box.pitchingAppearances ?? []) if (pitched(line)) mark(line.playerId, 'P');
  if (!box.pitchingAppearances && pitched({ ...box.pitching, details: box.details?.pitching }))
    mark(club.startingPitcher.id, 'P');
}

function pitched(line: PitchingLine & { details?: Partial<PitcherBoxDetails> }) {
  return [
    line.pitches,
    line.outs,
    line.walks,
    line.hits,
    line.strikeouts,
    line.runs,
    line.details?.battersFaced,
    line.details?.hitBatters,
    line.details?.balks,
    line.details?.pickoffs,
    line.details?.wildPitches,
  ].some((count) => (count ?? 0) > 0);
}

function markEntries(result: GameResult | undefined, side: BattingSide, mark: Mark) {
  for (const entry of result?.substitutions ?? [])
    for (const change of entry.changes)
      if (change.team === side) mark(change.incomingId, change.position);
}

function markRunners(result: GameResult | undefined, side: BattingSide, mark: Mark) {
  for (const play of result?.plays ?? [])
    if (play.batting === side) {
      mark(play.batterId);
      for (const runner of play.runners) mark(runner.playerId);
    }
  for (const play of result?.runnerPlays ?? []) if (play.batting === side) mark(play.runnerId);
  markIncidents(result, side, mark);
}

function markIncidents(result: GameResult | undefined, side: BattingSide, mark: Mark) {
  for (const incident of result?.incidents ?? [])
    if (incident.batting === side)
      for (const action of incident.actions) if (action.from > 0) mark(action.runnerId);
}

function markDefenders(
  box: TeamBoxScore,
  club: ExhibitionTeam,
  side: BattingSide,
  engine: number,
  events: readonly GameEvent[],
  mark: Mark,
) {
  for (const line of box.fielding ?? []) if (line.games > 0) mark(line.playerId, line.position);
  for (const event of events)
    if (event.batting !== side) {
      if (event.pitcherId) mark(event.pitcherId, 'P');
      for (const [position, id] of Object.entries(event.fielders ?? {})) mark(id, position);
    }
  if (!box.fielding && engine < 5 && box.pitching.pitches > 0)
    for (const player of club.lineup)
      if (player.position !== 'DH') mark(player.id, player.position);
}

function markBattingRoles(
  box: TeamBoxScore,
  club: ExhibitionTeam,
  players: ReadonlyMap<string, Set<string>>,
  mark: Mark,
) {
  for (const appearance of box.battingOrder ?? [])
    for (const role of appearance.roles)
      if (role === 'PH' || role === 'PR' || (role === 'DH' && players.has(appearance.playerId)))
        mark(appearance.playerId, role);
  for (const player of club.lineup)
    if (player.position === 'DH' && players.has(player.id)) mark(player.id, 'DH');
}
