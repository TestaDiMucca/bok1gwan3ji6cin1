import { PlayerCardLink } from '#components/players/player-card';
import { PlayerPreview } from '#components/players/player-preview';
import { gamePlayerCard } from '#components/players/game-player-card';
import type { ScrubPoolPlayer } from '#models/scrub';
import type { ExhibitionFixture } from '#models/exhibition';
import type { GameBoxScore } from '#models/game-result';
import { gamePlayers } from '#helpers/game-players';
import { IdentityMark, PlayerThumbnail } from '#components/portraits/appearance';
import { scrubCopy as copy } from '#copy/en/scrub';

export function ScrubPlayers({
  roster,
  score,
}: {
  roster: Pick<ExhibitionFixture, 'away' | 'home'>;
  score?: GameBoxScore;
}) {
  const all = new Map(
    [...gamePlayers(roster.away), ...gamePlayers(roster.home)].map((player) => [player.id, player]),
  );
  const assigned = new Set<string>();
  const teams = (['away', 'home'] as const).map((side) => {
    const team = roster[side],
      box = score?.[side];
    const ids = [
      ...new Set([
        ...team.lineup.map(({ id }) => id),
        ...(box?.battingOrder?.map(({ playerId }) => playerId) ?? []),
        ...(box?.batting.map(({ playerId }) => playerId) ?? []),
        ...(box?.pitchingAppearances?.map(({ playerId }) => playerId) ?? []),
        ...(box?.fielding?.map(({ playerId }) => playerId) ?? []),
      ]),
    ];
    ids.forEach((id) => assigned.add(id));
    return {
      team,
      players: ids.flatMap(
        (id) => team.lineup.find((player) => player.id === id) ?? all.get(id) ?? [],
      ),
    };
  });
  const spares = [...all.values()]
    .filter(({ id }) => !assigned.has(id))
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="scrub-participants">
      {teams.map(({ team, players }) => (
        <section className="league-panel" key={team.id}>
          <h2 className="portrait-identity">
            <IdentityMark kind="club" identity={team} />
            {team.name}
          </h2>
          <ol>
            {players.map((player) => (
              <li key={player.id}>
                <span className="portrait-identity">
                  <span className="roster-portrait">
                    <PlayerThumbnail player={player} identity={team} />
                  </span>
                  <PlayerPreview
                    player={gamePlayerCard(player, team)}
                    href={`/players/${encodeURIComponent(player.id)}`}
                  />
                  <span>{'position' in player ? player.position : 'P'}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      ))}
      <section className="league-panel scrub-spares">
        <h2>{copy.spares}</h2>
        <PoolPlayerCards players={spares} />
      </section>
    </div>
  );
}

export function ScrubPool({ players }: { players: readonly ScrubPoolPlayer[] }) {
  const sorted = [...players].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <section className="league-panel">
      <h2>{copy.pool}</h2>
      <PoolPlayerCards players={sorted} />
    </section>
  );
}

function PoolPlayerCards({
  players,
}: {
  players: readonly (Omit<ScrubPoolPlayer, 'position'> & { readonly position?: string })[];
}) {
  return (
    <ul className="player-card-grid">
      {players.map((player) => (
        <li key={player.id}>
          <PlayerCardLink
            player={{
              id: player.id,
              name: player.name,
              positions: [player.position ?? 'P'],
              artwork: player.portrait,
              height: player.height,
              weight: player.weight,
            }}
          />
        </li>
      ))}
    </ul>
  );
}
