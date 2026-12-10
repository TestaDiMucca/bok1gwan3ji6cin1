import { PlayerThumbnail } from '#components/portraits/appearance';
import { leagueCopy as copy } from '#copy/en/league';
import type {
  LeagueBatter,
  LeaguePitcher,
  LeagueTeamDetail,
  LeagueTeamSummary,
} from '#models/league/league';
import { PlayerLink } from '#components/league/player/league-stats';
import { displayPositions } from '#components/players/position-display';
import {
  battingAverage,
  earnedRunAverage,
  formatInnings,
  onBasePlusSlugging,
  whip,
} from '#helpers/statistics/stat-rates';
import { rate } from '#components/league/player/league-stats';

export function LeagueRoster({ detail }: { detail: LeagueTeamDetail }) {
  return (
    <div className="league-roster-grid">
      <PositionPlayers
        id="lineup"
        title={copy.battingOrder}
        identity={detail.team}
        players={detail.lineup}
      />
      <Pitchers
        id="rotation"
        title={copy.startingRotation}
        identity={detail.team}
        players={detail.rotation}
      />
      <PositionPlayers
        id="bench"
        title={copy.bench}
        identity={detail.team}
        players={detail.bench}
      />
      <Pitchers id="bullpen" title={copy.bullpen} identity={detail.team} players={detail.bullpen} />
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
                    <PlayerLink player={player} />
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
    </div>
  );
}

function PositionPlayers({
  id,
  title,
  players,
  identity,
}: {
  id: string;
  title: string;
  identity: LeagueTeamSummary;
  players: readonly LeagueBatter[];
}) {
  return (
    <section className="league-panel league-roster" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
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
                    <PlayerLink player={player} />
                    <span className="league-roster-stats">
                      {copy.statsColumns.atBats[0]} {player.seasonStats?.atBats ?? '–'} ·{' '}
                      {copy.statsColumns.average[0]}{' '}
                      {rate(player.seasonStats ? battingAverage(player.seasonStats) : null)} ·{' '}
                      {copy.statsColumns.ops[0]}{' '}
                      {rate(
                        player.seasonStats
                          ? onBasePlusSlugging(player.seasonStats, player.seasonStats.totalBases)
                          : null,
                      )}
                    </span>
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
  title,
  players,
  identity,
}: {
  id: string;
  title: string;
  identity: LeagueTeamSummary;
  players: readonly LeaguePitcher[];
}) {
  return (
    <section className="league-panel league-roster" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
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
                    <PlayerLink player={player} />
                    <span className="league-roster-stats">
                      {copy.statsColumns.inningsPitched[0]}{' '}
                      {player.seasonStats ? formatInnings(player.seasonStats.outs) : '–'} ·{' '}
                      {copy.statsColumns.era[0]}{' '}
                      {rate(player.seasonStats ? earnedRunAverage(player.seasonStats) : null)} ·{' '}
                      {copy.statsColumns.whip[0]}{' '}
                      {rate(player.seasonStats ? whip(player.seasonStats) : null)}
                    </span>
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
