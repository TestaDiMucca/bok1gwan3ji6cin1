import { Link } from 'react-router';
import type { PublicOffseasonTransaction } from '#models/offseason';

export function TradeActivityDetails({
  trade,
}: {
  trade: NonNullable<PublicOffseasonTransaction['trade']>;
}) {
  return (
    <ul className="league-list">
      {trade.map(({ player, from, to }) => (
        <li key={player.id}>
          <Link to={`/players/${encodeURIComponent(player.id)}`}>{player.name}</Link>
          {' · '}
          <Link to={`/teams/${encodeURIComponent(from.id)}`}>{from.name}</Link>
          {' → '}
          <Link to={`/teams/${encodeURIComponent(to.id)}`}>{to.name}</Link>
        </li>
      ))}
    </ul>
  );
}
