import { fieldPlayLabel, plateAppearanceLabel } from '#copy/en/baseball/baseball';
import { exhibitionCopy as copy } from '#copy/en/exhibition';
import { gamePlayers } from '#helpers/game-players';
import type { ExhibitionFixture } from '#models/exhibition';
import type { GameEvent } from '#models/game-result';
import type { ToastNotice } from '#components/ui/inline-toast';

export function fieldNotice(
  events: readonly GameEvent[],
  fixture: Pick<ExhibitionFixture, 'away' | 'home'>,
): ToastNotice | undefined {
  const event = events.findLast(
    ({ play, runnerPlay, incident, substitutions, injuries }) =>
      play || runnerPlay || incident || substitutions?.length || injuries?.length,
  );
  if (!event) return undefined;
  const { sequence, substitutions = [], injuries = [] } = event;
  const eventLabel = fieldPlayLabel(event);
  const labels = event.play
    ? [
        ...(event.incident || event.runnerPlay ? [eventLabel] : []),
        plateAppearanceLabel(event.play),
      ]
    : [eventLabel];
  const messages = labels.filter(
    (label, index): label is string => Boolean(label) && labels.indexOf(label) === index,
  );
  if (!substitutions.length && !injuries.length) {
    if (messages.length === 1) return { kind: 'field', sequence, message: messages[0] };
    return messages.length
      ? { kind: 'field', sequence, lines: messages.map((text) => ({ text })) }
      : undefined;
  }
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
  for (const text of messages) lines.push({ text });
  for (const { playerId, gamesOut } of injuries)
    lines.push({ text: copy.gameInjury(names.get(playerId) ?? playerId, gamesOut) });
  return { kind: 'field', sequence, lines };
}
