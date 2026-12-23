import { PlayerThumbnail } from '#components/portraits/appearance';
import { Link } from 'react-router';
import { leagueCopy as copy } from '#copy/en/league';
import type {
  LeagueBatter,
  LeaguePitcher,
  LeagueTeamDetail,
  LeagueTeamSummary,
} from '#models/league/league';
import { PlayerLink } from '#components/league/player/league-stats';
import { displayPositions } from '#components/players/position-display';
import { BatterRosterStats, PitcherRosterStats } from './roster-stats.tsx';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { FieldTooltip, TooltipScope } from '#components/ui/menu-controls';
import type { RosterMoveMetadata, RosterSection, TemporaryEvent } from '#models/temporary-event';
import { useLeagueId } from '#hooks/use-league-scope';
import { RosterModifiers, RosterModifierBadge } from './roster-modifiers.tsx';
import { fullStatsHref } from '#components/statistics/links';
import { PlayerDisciplineProvider } from '#components/league/discipline-badge';
import { SuspensionStatus } from '#components/players/player-status';

export function LeagueRoster({ detail }: { detail: LeagueTeamDetail }) {
  const ids = [
    ...detail.lineup,
    ...detail.rotation,
    ...detail.bench,
    ...detail.bullpen,
    ...(detail.farmAssignments ?? []).map(({ player }) => player),
    ...(detail.injuredList ?? []),
    ...(detail.suspendedList ?? []),
  ].map((player) => player.id);
  return (
    <PlayerDisciplineProvider ids={ids}>
      <RosterModifiers ids={ids}>
        <TooltipScope>
          <div className="league-roster-grid">
            <PositionPlayers
              id="lineup"
              section="lineup"
              title={detail.continuousBattingOrder ? copy.primaryFielders : copy.primaryLineup}
              identity={detail.team}
              players={detail.lineup}
            />
            <Pitchers
              id="rotation"
              section="rotation"
              title={copy.primaryRotation}
              identity={detail.team}
              players={detail.rotation}
            />
            <PositionPlayers
              id="bench"
              section="bench"
              title={detail.continuousBattingOrder ? copy.extraHitters : copy.bench}
              identity={detail.team}
              players={detail.bench}
            />
            <Pitchers
              id="bullpen"
              section="bullpen"
              title={copy.bullpen}
              identity={detail.team}
              players={detail.bullpen}
            />
            {Boolean(detail.injuredList?.length) && (
              <section className="league-panel league-roster" aria-labelledby="injured-list">
                <h3 id="injured-list">{copy.injuredList}</h3>
                <table aria-labelledby="injured-list">
                  <thead>
                    <tr>
                      <th scope="col">{copy.player}</th>
                      <th scope="col">{copy.position}</th>
                      <th scope="col">{copy.gamesRemaining}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.injuredList?.map((player) => (
                      <tr key={player.id}>
                        <th scope="row">
                          <span className="league-roster-name">
                            <PlayerLink player={player} showNickname={false} />
                            {player.suspended && <SuspensionStatus />}
                            <RosterModifierBadge id={player.id} />
                            <RosterMovement events={player.temporaryEvents} section="injuredList" />
                          </span>
                        </th>
                        <td>
                          {displayPositions([
                            player.position ?? 'P',
                            ...(player.secondaryPositions ?? []),
                          ]).join(' / ')}
                        </td>
                        <td>{player.gamesRemaining}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
            {!!detail.suspendedList?.length && (
              <section className="league-panel league-roster" aria-labelledby="suspended-list">
                <h3 id="suspended-list">{copy.suspendedList}</h3>
                <table aria-labelledby="suspended-list">
                  <thead>
                    <tr>
                      <th scope="col">{copy.player}</th>
                      <th scope="col">{copy.position}</th>
                      <th scope="col">{copy.gamesRemaining}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.suspendedList.map((player) => (
                      <tr key={player.id}>
                        <th scope="row">
                          <span className="league-roster-name">
                            <PlayerLink player={player} showNickname={false} />
                            <SuspensionStatus />
                          </span>
                        </th>
                        <td>
                          {displayPositions([
                            player.position ?? 'P',
                            ...(player.secondaryPositions ?? []),
                          ]).join(' / ')}
                        </td>
                        <td>{player.gamesRemaining}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
            {!!detail.farmAssignments?.length && (
              <FarmAssignments players={detail.farmAssignments} />
            )}
          </div>
        </TooltipScope>
      </RosterModifiers>
    </PlayerDisciplineProvider>
  );
}

function FarmAssignments({
  players,
}: {
  players: NonNullable<LeagueTeamDetail['farmAssignments']>;
}) {
  return (
    <section className="league-panel league-roster" aria-labelledby="farm-assignments">
      <h3 id="farm-assignments">{copy.farmAssignments}</h3>
      <table aria-labelledby="farm-assignments">
        <thead>
          <tr>
            <th scope="col">{copy.player}</th>
            <th scope="col">{copy.position}</th>
            <th scope="col">
              <abbr title={copy.batsThrows}>{copy.batsThrowsShort}</abbr>
            </th>
          </tr>
        </thead>
        <tbody>
          {players.map(({ role, player }) => (
            <tr key={player.id}>
              <th scope="row">
                <span className="portrait-identity roster-portrait">
                  <PlayerThumbnail player={player} />
                  <span className="league-roster-name">
                    <PlayerLink player={player} showNickname={false} />
                    <RosterModifierBadge id={player.id} />
                  </span>
                </span>
              </th>
              <td>
                {role === 'pitcher'
                  ? 'P'
                  : displayPositions([player.position, ...(player.secondaryPositions ?? [])]).join(
                      ' / ',
                    )}
              </td>
              <td>
                {player.bats ? (
                  <>
                    <abbr title={copy.handedness[player.bats]}>{copy.handCode[player.bats]}</abbr>{' '}
                    /{' '}
                  </>
                ) : null}
                <abbr title={copy.handedness[player.throws]}>{copy.handCode[player.throws]}</abbr>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function PositionPlayers({
  id,
  section,
  title,
  players,
  identity,
}: {
  id: string;
  section: RosterSection;
  title: string;
  identity: LeagueTeamSummary;
  players: readonly LeagueBatter[];
}) {
  return (
    <section className="league-panel league-roster" aria-labelledby={id}>
      <RosterHeading
        id={id}
        title={title}
        identity={identity}
        discipline={section === 'lineup' ? 'batting' : undefined}
      />
      <table aria-labelledby={id}>
        <thead>
          <tr>
            <th scope="col">{copy.player}</th>
            <th scope="col">{copy.position}</th>
            <th scope="col">
              <abbr title={copy.batsThrows}>{copy.batsThrowsShort}</abbr>
            </th>
          </tr>
        </thead>
        <tbody>
          {players.map((player) => (
            <tr key={player.id}>
              <th scope="row">
                <span className="portrait-identity roster-portrait">
                  <PlayerThumbnail player={player} identity={identity} />
                  <span className="league-roster-identity">
                    <span className="league-roster-name">
                      <PlayerLink player={player} showNickname={false} />
                      <RosterModifierBadge id={player.id} />
                      <RosterMovement
                        events={player.temporaryEvents}
                        movement={player.rosterMovement}
                        section={section}
                      />
                    </span>
                    <BatterRosterStats stats={player.seasonStats} />
                  </span>
                </span>
              </th>
              <td>
                {displayPositions([player.position, ...(player.secondaryPositions ?? [])]).join(
                  ' / ',
                )}
              </td>
              <td>
                <abbr title={copy.handedness[player.bats]}>{copy.handCode[player.bats]}</abbr> /{' '}
                <abbr title={copy.handedness[player.throws]}>{copy.handCode[player.throws]}</abbr>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Pitchers({
  id,
  section,
  title,
  players,
  identity,
}: {
  id: string;
  section: RosterSection;
  title: string;
  identity: LeagueTeamSummary;
  players: readonly LeaguePitcher[];
}) {
  return (
    <section className="league-panel league-roster" aria-labelledby={id}>
      <RosterHeading
        id={id}
        title={title}
        identity={identity}
        discipline={section === 'rotation' ? 'pitching' : undefined}
      />
      <table aria-labelledby={id}>
        <thead>
          <tr>
            <th scope="col">{copy.player}</th>
            <th scope="col">{copy.throws}</th>
          </tr>
        </thead>
        <tbody>
          {players.map((player) => (
            <tr key={player.id}>
              <th scope="row">
                <span className="portrait-identity roster-portrait">
                  <PlayerThumbnail player={player} identity={identity} />
                  <span className="league-roster-identity">
                    <span className="league-roster-name">
                      <PlayerLink player={player} showNickname={false} />
                      <RosterModifierBadge id={player.id} />
                      <RosterMovement
                        events={player.temporaryEvents}
                        movement={player.rosterMovement}
                        section={section}
                      />
                    </span>
                    <PitcherRosterStats stats={player.seasonStats} />
                  </span>
                </span>
              </th>
              <td>{copy.handedness[player.throws]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function RosterHeading({
  id,
  title,
  identity,
  discipline,
}: {
  id: string;
  title: string;
  identity: LeagueTeamSummary;
  discipline?: 'batting' | 'pitching';
}) {
  const leagueId = useLeagueId();
  return (
    <div className="league-panel-heading">
      <h3 id={id}>{title}</h3>
      {discipline && (
        <Link
          className="league-action team-schedule-link"
          to={fullStatsHref(
            leagueId ?? identity.leagueId,
            identity.seasonNumber ? String(identity.seasonNumber) : null,
            discipline,
            'players',
            identity.id,
          )}
        >
          {copy.fullStats}
        </Link>
      )}
    </div>
  );
}

export function RosterMovement({
  events,
  movement,
  section,
}: {
  events: readonly TemporaryEvent[] | undefined;
  movement?: RosterMoveMetadata;
  section: RosterSection;
}) {
  const eventMovement = events?.find(
    (event) => event.eventType === 'roster-move' && event.metadata.toSection === section,
  );
  const moveMetadata = movement?.toSection === section ? movement : eventMovement?.metadata;
  const direction = moveMetadata?.direction;
  const move = moveMetadata?.move;
  const label =
    typeof move === 'string'
      ? (copy.rosterMoves as Readonly<Record<string, string>>)[move]
      : undefined;
  if ((direction !== 'up' && direction !== 'down') || !label) return null;
  const Icon = direction === 'up' ? ArrowUp : ArrowDown;
  return (
    <FieldTooltip
      label={label}
      text={label}
      children={
        <span
          className={`league-roster-move league-roster-move-${direction}`}
          aria-label={label}
          tabIndex={0}
        >
          <Icon aria-hidden="true" size={14} strokeWidth={2.5} />
        </span>
      }
    />
  );
}
