import {
  baseballCopy,
  incidentLabel,
  playLabel,
  runnerPlayLabel,
} from '#copy/en/baseball/baseball';
import { exhibitionCopy as copy } from '#copy/en/exhibition';
import { gamePlayers } from '#helpers/game-players';
import { playerDisplayName } from '#helpers/player-display-name';
import type { ExhibitionSnapshot } from '#models/exhibition';
import type {
  GameInjury,
  GameEjectionEvent,
  GameManagerEjectionEvent,
  IncidentDetail,
  AutomaticOutEvent,
  GameResult,
  PlateAppearanceEvent,
  RunnerPlayEvent,
  SubstitutionEvent,
} from '#models/game-result';
import { InningTag } from '#components/exhibition/inning-tag';
import { SubstitutionLog } from './substitution-log.tsx';
import { PlayModifierBadges } from '../modifier-badges.tsx';
import type { AdminGameModifiers } from '#models/game-modifiers';

interface PlayLogProps {
  exhibition: Extract<ExhibitionSnapshot, { status: 'final' }>;
  adminModifiers?: AdminGameModifiers;
}

export function PlayLog({ exhibition: { away, home, result }, adminModifiers }: PlayLogProps) {
  const names = new Map(
    [...gamePlayers(away), ...gamePlayers(home)].map((player) => [
      player.id,
      playerDisplayName(player),
    ]),
  );
  const byInning = new Map<number, LogEntry[]>();
  for (const play of orderedLog(result)) {
    const inningPlays = byInning.get(play.inning);
    if (inningPlays) inningPlays.push(play);
    else byInning.set(play.inning, [play]);
  }
  const finalInning = Math.max(...byInning.keys());
  const pitcherByPlay = new Map(
    result.plays.map((play, index) => [play, adminModifiers?.playPitchers?.[index]]),
  );

  return (
    <section className="play-log" aria-labelledby="play-log-title">
      <h2 id="play-log-title">{copy.playLog}</h2>
      {[...byInning].map(([inning, plays]) => (
        <details key={inning} open={inning === finalInning}>
          <summary>{copy.inning(inning)}</summary>
          <ol className="play-list">
            {plays.map((play, index) =>
              'slot' in play ? (
                <li key={index}>
                  <InningTag batting={play.batting} inning={play.inning} />{' '}
                  {copy.automaticOut(play.slot + 1)}
                </li>
              ) : 'changes' in play ? (
                <li key={index}>
                  <InningTag batting={play.batting} inning={play.inning} />{' '}
                  <SubstitutionLog changes={play.changes} names={names} />
                </li>
              ) : 'gamesOut' in play ? (
                <li key={index}>
                  <InningTag batting={play.batting} inning={play.inning} />{' '}
                  {copy.gameInjury(names.get(play.playerId) ?? play.playerId, play.gamesOut)}
                </li>
              ) : 'managerId' in play ? (
                <li key={index}>
                  <InningTag batting={play.batting} inning={play.inning} />{' '}
                  {copy.gameManagerEjection}
                  {play.actingCoachName && <> · {copy.actingCoach(play.actingCoachName)}</>}
                </li>
              ) : 'reason' in play ? (
                <li key={index}>
                  <InningTag batting={play.batting} inning={play.inning} />{' '}
                  {copy.gameEjection(names.get(play.playerId) ?? play.playerId)}
                </li>
              ) : 'kind' in play ? (
                <li key={index}>
                  <InningTag batting={play.batting} inning={play.inning} /> {incidentLabel(play)}
                  {play.actions.length > 0 &&
                    ` · ${play.actions.map((action) => names.get(action.runnerId) ?? action.runnerId).join(', ')}`}
                </li>
              ) : 'runnerId' in play ? (
                <li key={index}>
                  <InningTag batting={play.batting} inning={play.inning} />{' '}
                  {names.get(play.runnerId)} · {runnerPlayLabel(play)}
                </li>
              ) : (
                <li key={index}>
                  <details>
                    <summary>
                      <InningTag batting={play.batting} inning={play.inning} />{' '}
                      {names.get(play.batterId)} · {playLabel(play)}
                      <PlayModifierBadges
                        modifiers={adminModifiers}
                        play={play}
                        pitcherId={pitcherByPlay.get(play)}
                        teams={{ away, home }}
                      />
                      {play.contact &&
                        ` · ${play.contact.launchAngle}°${play.contact.fielder ? ` · ${play.contact.fielder}` : ''}`}
                      {play.scoredPlayerIds.length > 0 &&
                        ` · ${copy.scored(play.scoredPlayerIds.map((id) => names.get(id)).join(', '))}`}
                    </summary>
                    <ol className="pitch-list">
                      {play.pitches.map((pitch, pitchIndex) => (
                        <li key={pitchIndex}>
                          {pitch.countBefore.balls}–{pitch.countBefore.strikes} ·{' '}
                          {baseballCopy.pitchDescription(pitch)}
                        </li>
                      ))}
                    </ol>
                  </details>
                </li>
              ),
            )}
          </ol>
        </details>
      ))}
    </section>
  );
}

type LogEntry =
  | PlateAppearanceEvent
  | RunnerPlayEvent
  | SubstitutionEvent
  | GameInjury
  | GameEjectionEvent
  | GameManagerEjectionEvent
  | AutomaticOutEvent
  | IncidentDetail;

function orderedLog({
  plays,
  runnerPlays = [],
  incidents = [],
  substitutions = [],
  injuries = [],
  ejections = [],
  managerEjections = [],
  automaticOuts = [],
}: GameResult) {
  const entries: LogEntry[] = [];
  const between = [
    ...substitutions,
    ...runnerPlays,
    ...injuries,
    ...incidents,
    ...ejections,
    ...managerEjections,
    ...automaticOuts,
  ].sort(
    (a, b) =>
      (a.afterPlateAppearances ?? plays.length) - (b.afterPlateAppearances ?? plays.length) ||
      (a.sequence ?? 0) - (b.sequence ?? 0),
  );
  let cursor = 0;
  for (let index = 0; index <= plays.length; index++) {
    while (
      between[cursor] &&
      Math.min(between[cursor].afterPlateAppearances ?? plays.length, plays.length) === index
    )
      entries.push(between[cursor++]);
    if (index < plays.length) entries.push(plays[index]);
  }
  return entries;
}
