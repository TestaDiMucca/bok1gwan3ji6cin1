import { isFieldingError } from '#helpers/fielding-errors';
import { scoreCopy as copy } from '#copy/en/exhibition';
import { gamePlayers } from '#helpers/game-players';
import { playerSurname } from '#helpers/generation/names';
import type { ExhibitionTeam, FieldingPosition } from '#models/exhibition';
import type {
  BattingSide,
  DefensiveTouch,
  GameResult,
  PlateAppearanceEvent,
  TeamBoxScore,
} from '#models/game-result';

export interface BoxNoteContext {
  side: BattingSide;
  opponent: ExhibitionTeam;
  result?: GameResult;
}

type Positions = Map<FieldingPosition, string | null>;
type Names = Map<string, string>;
type ErrorKind = 'fielding' | 'throw' | undefined;
const outfield = new Set<FieldingPosition>(['LF', 'CF', 'RF']);

function touchCredits(touches: readonly DefensiveTouch[]) {
  const handlers = new Set<FieldingPosition>();
  const retired = new Set<string>();
  const credits: { passers: FieldingPosition[]; touch: DefensiveTouch }[] = [];
  for (const touch of touches) {
    if (touch.retires) {
      if (retired.has(touch.retires)) continue;
      retired.add(touch.retires);
      credits.push({
        passers: [...handlers].filter((position) => position !== touch.fielder),
        touch,
      });
      handlers.clear();
    }
    handlers.add(touch.fielder);
  }
  return credits;
}

function positionPlayers(score: TeamBoxScore): Positions {
  const players: Positions = new Map();
  for (const line of score.fielding ?? []) {
    if (line.position === 'DH') continue;
    const previous = players.get(line.position);
    players.set(
      line.position,
      previous === undefined || previous === line.playerId ? line.playerId : null,
    );
  }
  return players;
}

function namesFor(team: ExhibitionTeam): Names {
  return new Map(gamePlayers(team).map((player) => [player.id, playerSurname(player)]));
}

function doublePlayChain(
  play: PlateAppearanceEvent,
  credits: ReturnType<typeof touchCredits>,
  positions: Positions,
  names: Names,
) {
  if (play.outsRecorded !== 2 || credits.length !== 2) return;
  const defense = play.defense ?? [];
  const end = defense.lastIndexOf(credits[1].touch);
  const chain = defense
    .slice(0, end + 1)
    .filter(({ fielder }, index, all) => all[index - 1]?.fielder !== fielder)
    .map(({ fielder }) => names.get(positions.get(fielder) ?? ''));
  return chain.length > 1 && chain.every(Boolean) ? chain.join('-') : undefined;
}

function assistDetails(
  play: PlateAppearanceEvent,
  credits: ReturnType<typeof touchCredits>,
  positions: Positions,
  names: Names,
  opponents: Names,
) {
  const details: { id: string; text: string }[] = [];
  for (const { passers, touch } of credits) {
    const base =
      touch.at.kind === 'base'
        ? touch.at.base
        : play.runners?.find(
            (runner) => runner.playerId === touch.retires && runner.result === 'out',
          )?.to;
    const runner = touch.retires && opponents.get(touch.retires);
    if (!base || !runner) continue;
    for (const position of passers) {
      const id = positions.get(position);
      const name = id && names.get(id);
      if (outfield.has(position) && id && name)
        details.push({ id, text: copy.outfieldAssistDetail(name, runner, base) });
    }
  }
  return details;
}

function recordedNotes(context: BoxNoteContext | undefined, positions: Positions, names: Names) {
  const assists = new Map<string, string[]>();
  const doublePlays: string[] = [];
  const errors = recordedErrors(context, positions);
  if (!context?.result) return { assists, doublePlays, errors };
  const opponents = namesFor(context.opponent);
  for (const play of context.result.plays ?? []) {
    if (play.batting === context.side) continue;
    const credits = touchCredits(play.defense ?? []);
    const chain = doublePlayChain(play, credits, positions, names);
    if (chain) doublePlays.push(chain);
    for (const { id, text } of assistDetails(play, credits, positions, names, opponents))
      assists.set(id, [...(assists.get(id) ?? []), text]);
  }
  return { assists, doublePlays, errors };
}

function recordedErrors(context: BoxNoteContext | undefined, positions: Positions) {
  const errors = new Map<string, ErrorKind[]>();
  if (!context?.result) return errors;
  const addError = (position: FieldingPosition | undefined, kind?: ErrorKind) => {
    const id = position && positions.get(position);
    if (id) errors.set(id, [...(errors.get(id) ?? []), kind]);
  };
  for (const play of context.result.plays ?? []) {
    if (play.batting !== context.side && isFieldingError(play)) {
      addError(play.contact?.fielding?.fielder, errorKind(play));
    }
  }
  for (const incident of context.result.incidents ?? []) {
    if (
      incident.batting !== context.side &&
      (incident.charge === 'throwingError' || incident.throwingError)
    )
      addError(incident.defense?.[0]?.fielder, 'throw');
  }
  return errors;
}

function errorKind(play: PlateAppearanceEvent): ErrorKind {
  const misplay = play.contact?.fielding?.misplay;
  if (misplay === 'muff' || play.contact?.infieldFlyError) return 'fielding';
  return misplay === 'throw' ? 'throw' : undefined;
}

function fieldingCounts(score: TeamBoxScore) {
  const errors = new Map<string, number>();
  const assists = new Map<string, number>();
  for (const line of score.fielding ?? []) {
    if (line.errors) errors.set(line.playerId, (errors.get(line.playerId) ?? 0) + line.errors);
    if (line.position !== 'DH' && outfield.has(line.position) && line.assists)
      assists.set(line.playerId, (assists.get(line.playerId) ?? 0) + line.assists);
  }
  return { errors, assists };
}

function errorDetails(name: string, count: number, kinds?: ErrorKind[]) {
  if (!kinds || kinds.length !== count) return [copy.fieldingError(name, count)];
  const totals = new Map<ErrorKind, number>();
  for (const kind of kinds) totals.set(kind, (totals.get(kind) ?? 0) + 1);
  return [...totals].map(([kind, value]) => copy.fieldingError(name, value, kind));
}

export function fieldingNoteLines(
  team: ExhibitionTeam,
  score: TeamBoxScore,
  context?: BoxNoteContext,
) {
  if (!score.fielding?.length) return [];
  const names = namesFor(team);
  const recorded = recordedNotes(context, positionPlayers(score), names);
  const counts = fieldingCounts(score);
  const assists = [...counts.assists].flatMap(([id, count]) => {
    const name = names.get(id);
    if (!name) return [];
    const details = recorded.assists.get(id);
    return details?.length === count ? details : [`${name} ${count}`];
  });
  const errors = [...counts.errors].flatMap(([id, count]) => {
    const name = names.get(id);
    if (!name) return [];
    return errorDetails(name, count, recorded.errors.get(id));
  });
  return [
    [copy.fieldingNoteLabels.outfieldAssists, assists.join('; ')],
    [copy.fieldingNoteLabels.doublePlays, recorded.doublePlays.join('; ')],
    [copy.fieldingNoteLabels.errors, errors.join('; ')],
  ] as const;
}
