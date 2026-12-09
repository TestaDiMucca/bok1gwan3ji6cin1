import { fieldPlayLabel } from '#copy/en/baseball/baseball';
import { exhibitionCopy as copy } from '#copy/en/exhibition';
import { gamePlayers } from '#helpers/game-players';
import type { ExhibitionFixture } from '#models/exhibition';
import type { GameEvent } from '#models/game-result';

export function fieldNotice(
  events: readonly GameEvent[],
  fixture: Pick<ExhibitionFixture, 'away' | 'home'>,
) {
  const event = events.findLast(
    ({ play, runnerPlay, incident, substitutions, injuries }) =>
      play || runnerPlay || incident || substitutions?.length || injuries?.length,
  );
  if (!event) return undefined;
  const { sequence, substitutions = [], injuries = [] } = event;
  const message = fieldPlayLabel(event);
  if (!substitutions.length && !injuries.length) return message ? { sequence, message } : undefined;
  const names = new Map(
    [...gamePlayers(fixture.away), ...gamePlayers(fixture.home)].map(({ id, name }) => [id, name]),
  );
  const lines: { text: string; muted?: boolean }[] = substitutions.flatMap(
    ({ outgoingId, incomingId, position }) =>
      outgoingId === incomingId
        ? [{ text: copy.positionChange(names.get(incomingId) ?? incomingId, position) }]
        : [
            { text: copy.substitutionOut(names.get(outgoingId) ?? outgoingId), muted: true },
            { text: copy.substitutionIn(names.get(incomingId) ?? incomingId) },
          ],
  );
  if (message) lines.push({ text: message });
  for (const { playerId, gamesOut } of injuries)
    lines.push({ text: copy.gameInjury(names.get(playerId) ?? playerId, gamesOut) });
  return { sequence, lines };
}
