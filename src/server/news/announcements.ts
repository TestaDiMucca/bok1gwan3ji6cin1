import type { DatabaseSync } from 'node:sqlite';
import { writeHeadline, type HeadlineKind } from './headlines.ts';
import { announceSeriesOpening } from './game-milestones.ts';

const welcome = [
  'The presses are running. News from across the baseball world is now on the wire.',
  'The baseball wire is open. Dispatches from the diamonds are coming in.',
  'The clubhouse bulletin is live. Scores, signings and big moments now have a home.',
];

const opening = [
  '{league} open the season. The first slate is underway.',
  'First pitches are in for {league}. A new season begins.',
  '{league} are back on the field as the opening slate begins.',
];

function announce(
  db: DatabaseSync,
  id: string,
  kind: Extract<HeadlineKind, 'newsOnline' | 'openingSlate'>,
  titles: readonly string[],
  now: number,
  league?: { id: string; season: string; name: string },
) {
  if (
    !db.prepare('INSERT INTO headline_announcements(id) VALUES(?) ON CONFLICT DO NOTHING').run(id)
      .changes
  )
    return;
  const index =
    [...id].reduce((hash, char) => (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0, 0) %
    titles.length;
  const title = titles[index].replaceAll('{league}', league?.name ?? '');
  writeHeadline(db, {
    id,
    kind,
    teamId: null,
    leagueId: league?.id ?? null,
    seasonId: league?.season ?? null,
    now,
    title,
    links: league
      ? [{ label: league.name, path: '/leagues/' + encodeURIComponent(league.id) }]
      : [],
  });
}

export function announceNewsOnline(db: DatabaseSync, now = Date.now()) {
  announce(db, 'news-online', 'newsOnline', welcome, now);
}

export function announceOpeningSlate(db: DatabaseSync, gameId: string, now: number) {
  announceSeriesOpening(db, gameId, now);
  const rows = db
    .prepare(
      `SELECT s.id,s.league_id,l.name FROM scheduled_games g
    JOIN seasons s ON s.id=g.season_id JOIN leagues l ON l.id=s.league_id
    WHERE g.id=? AND g.slate=1 AND g.phase='regular' AND s.schedule_published=1 AND l.competition_kind='ordinary'
    UNION ALL
    SELECT s.id,s.league_id,l.name FROM scheduled_games g JOIN seasons s ON s.id=g.away_season_id
    JOIN leagues l ON l.id=s.league_id
    WHERE g.id=? AND g.slate=1 AND g.phase='regular' AND s.schedule_published=1 AND l.competition_kind='ordinary'`,
    )
    .all(gameId, gameId);
  for (const row of rows)
    announce(db, 'opening:' + row.id, 'openingSlate', opening, now, {
      id: String(row.league_id),
      season: String(row.id),
      name: String(row.name),
    });
}
