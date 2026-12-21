import type { DatabaseSync } from 'node:sqlite';
import { playerDisplayName } from '#helpers/player-display-name';
import { displayPlayerName } from '#server/baseball/players/display-name';
import { boxScoreTeamLink } from '#helpers/game-box-score-link';
import {
  headlinePageSize,
  type Headline,
  type HeadlineLink,
  type HeadlineScope,
} from '#models/headline';

export type HeadlineTemplateKind =
  | 'discipline'
  | 'noHitter'
  | 'perfectGame'
  | 'blowout'
  | 'injury'
  | 'division'
  | 'wildCard'
  | 'postseason'
  | 'postseasonGame'
  | 'series'
  | 'champion'
  | 'grandSlam'
  | 'marathonGame'
  | 'walkoffRbi'
  | 'offPosition'
  | 'rosterPromotion'
  | 'allPaReached'
  | 'takesFirst'
  | 'fallsLast'
  | 'seriesOpener'
  | 'seriesSweep'
  | 'winStreak'
  | 'lossStreak'
  | 'signing'
  | 'trade'
  | 'award'
  | 'awardGroup'
  | 'worldHonor'
  | 'hallInduction'
  | 'allStarSelection'
  | 'callup'
  | 'ejection'
  | 'performanceBench'
  | 'regrouping'
  | 'playoffClinch'
  | 'halfway'
  | 'halfwayTie'
  | 'leagueClosure'
  | 'teamClosure'
  | 'seasonPublished';

export type HeadlineKind =
  HeadlineTemplateKind | 'newsOnline' | 'openingSlate' | 'closure' | 'civicReturn';

type HeadlineLevel = 'team' | 'league' | 'world';
const headlineLifetime = 48 * 60 * 60 * 1000;

const headlineScopeByKind: Record<HeadlineKind, HeadlineLevel> = {
  // A postgame review confirms a fictional rules violation.
  discipline: 'team',
  // A completed game records no hits for the opposing team.
  noHitter: 'world',
  // A completed game records no baserunners for the opposing team.
  perfectGame: 'world',
  // The winner finishes at least 10 runs ahead.
  blowout: 'league',
  // An injury removes a player for at least 75% of the role range.
  injury: 'league',
  // A team clinches its division or is seeded as division champion.
  division: 'world',
  // A team clinches or is seeded for a wild-card berth.
  wildCard: 'world',
  // The postseason field and seeds are announced.
  postseason: 'world',
  // A postseason game is decided.
  postseasonGame: 'world',
  // A team advances from a postseason series.
  series: 'world',
  // The season playoff record names a champion.
  champion: 'world',
  // A home run scores four runs for the batter's club.
  grandSlam: 'team',
  // A non-forfeit game reaches the 14th inning.
  marathonGame: 'league',
  // The home team wins on a final plate appearance with RBI credit.
  walkoffRbi: 'team',
  // A player fields at a position outside their listed training.
  offPosition: 'league',
  // A reserve replaces a starter in the lineup or rotation.
  rosterPromotion: 'team',
  // A batter reaches base on every plate appearance in one game.
  allPaReached: 'league',
  // A game moves a team into first place in its division.
  takesFirst: 'league',
  // A game moves a team into last place in its division.
  fallsLast: 'league',
  // A key regular-season or postseason matchup opens a series.
  seriesOpener: 'league',
  // A team wins every game in a completed series.
  seriesSweep: 'league',
  // A team reaches a 10-game winning streak.
  winStreak: 'league',
  // A team reaches a 10-game losing streak.
  lossStreak: 'league',
  // A player with a top scouting percentile signs with a team.
  signing: 'world',
  // A player with a top scouting percentile changes teams in a trade.
  trade: 'world',
  // An individual season award is assigned.
  award: 'world',
  // A team award or championship ring is assigned.
  awardGroup: 'world',
  // A world award window closes with an individual winner.
  worldHonor: 'world',
  // A retired player enters the Hall of Fame.
  hallInduction: 'world',
  // The league announces its All-Star selections.
  allStarSelection: 'league',
  // A player makes their first Sun-tier callup.
  callup: 'league',
  // The baseball news feed becomes available.
  newsOnline: 'world',
  // A former player returns to their home world as a civic figure.
  civicReturn: 'world',
  // A published league starts its first regular-season slate.
  openingSlate: 'world',
  // A scheduled club or league closure commits after its season.
  closure: 'world',
  leagueClosure: 'world',
  teamClosure: 'world',
  ejection: 'team',
  performanceBench: 'team',
  regrouping: 'team',
  playoffClinch: 'world',
  halfway: 'world',
  halfwayTie: 'world',
  seasonPublished: 'world',
};

const templates: Record<HeadlineTemplateKind, readonly string[]> = {
  discipline: [
    '{player} suspended after a confirmed rules violation',
    'Discipline ruling sidelines {player}',
  ],
  noHitter: [
    '{team} throw a no-hitter',
    'No hits allowed by {team}',
    '{team} finish a no-hit game',
  ],
  perfectGame: [
    '{team} pitch a perfect game',
    'Perfect game for {team}',
    '{team} retire every batter',
  ],
  blowout: [
    '{team} roll to a {score} win',
    '{team} win big, {score}',
    '{team} overpower {opponent}, {score}',
  ],
  injury: [
    '{player} out for {days} games',
    '{team} lose {player} for {days} games',
    '{player} faces {days} games out',
  ],
  division: [
    '{team} clinch the division',
    'Division title secured by {team}',
    '{team} lock up a division berth',
  ],
  wildCard: [
    '{team} clinch a wild card',
    'Wild card secured by {team}',
    '{team} lock up a wild card berth',
  ],
  postseason: [
    'Postseason field is set, led by {team}',
    '{team} lead the postseason field',
    'Postseason begins with {team} as top seed',
  ],
  postseasonGame: [
    '{team} win postseason game, {score}',
    'Postseason victory for {team}, {score}',
    '{team} beat {opponent} in postseason play, {score}',
  ],
  series: [
    '{team} advance past {opponent}',
    '{team} take the series over {opponent}',
    'Series win sends {team} onward',
  ],
  champion: [
    '{team} are champions',
    'Championship goes to {team}',
    '{team} claim the championship',
  ],
  grandSlam: [
    '{player} belts a grand slam for {team}',
    'Grand slam for {player} of {team}',
    '{player} clears the bases with a homer',
  ],
  marathonGame: [
    '{team} and {opponent} reach the 14th inning',
    'Marathon game: {team} vs. {opponent} reaches the 14th',
    '{team} and {opponent} battle into the 14th inning',
  ],
  walkoffRbi: [
    '{player} sends {team} home happy with the walk-off RBI',
    'Walk-off hero: {player} drives in the winner for {team}',
    '{player} delivers the final blow as {team} walk it off',
  ],
  offPosition: [
    '{player} takes an unlikely shift at {positions} for {team}',
    '{team} call on {player} to cover {positions}',
    '{player} goes off script at {positions} for {team}',
  ],
  rosterPromotion: [
    '{team} shake up the {role}: {player} rises as {demoted} steps aside',
    '{player} moves into the {role} while {demoted} moves out for {team}',
    'A new look in the {role}: {player} replaces {demoted} for {team}',
  ],
  allPaReached: [
    '{player} reaches base in all {trips} trips for {team}',
    'Perfect on the paths: {player} reaches base every time up for {team}',
    '{player} keeps reaching base, all {trips} times up for {team}',
  ],
  takesFirst: [
    '{team} leapfrog {opponent} into first place in {division}',
    'First place is theirs: {team} pass {opponent} in {division}',
    '{team} seize the {division} lead from {opponent}',
  ],
  fallsLast: [
    '{team} hit the bottom of {division} behind {opponent}',
    '{team} slip into last place in {division}, trailing {opponent}',
    'A tough turn in {division}: {team} fall behind {opponent} into last',
  ],
  seriesOpener: [
    'A heavyweight matchup: {team} open a series with {opponent}',
    'First pitch, big stakes: {team} meet {opponent} in a key series',
    'The standings get a stress test as {team} face {opponent}',
  ],
  seriesSweep: [
    '{team} sweep {opponent} and leave no doubt',
    'Three cheers for {team}: {opponent} are swept aside',
    '{team} finish the job with a clean sweep over {opponent}',
  ],
  winStreak: [
    '{team} win 10 straight',
    '{team} reach a 10-game winning streak',
    'Ten wins in a row for {team}',
  ],
  lossStreak: [
    '{team} drop 10 straight',
    '{team} reach a 10-game losing streak',
    'Ten losses in a row for {team}',
  ],
  signing: ['{team} sign {player}', '{player} joins {team}', '{team} land {player} in free agency'],
  trade: ['{team} acquire {player} from {other}', '{player} joins {team} in a trade with {other}'],
  award: ['{award} goes to {recipient}', '{recipient} wins {award}'],
  awardGroup: ['{team} receive {award}', '{award} for {team}'],
  worldHonor: ['{award} goes to {recipient}', '{recipient} claims {award}'],
  hallInduction: ['{recipient} joins the Hall of Fame', 'Hall of Fame welcomes {recipient}'],
  allStarSelection: [
    '{league} announces its All-Star rosters',
    'The All-Star selections are in for {league}',
  ],
  callup: [
    '{team} call up {player} for the first time in the Sun tier',
    'First Sun callup for {player} with {team}',
    '{player} gets a Sun tier call from {team}',
  ],
  ejection: [
    '{person} gets the hook for {team}',
    '{team} lose {person} to an ejection',
    '{person} is tossed from the {team} game',
  ],
  performanceBench: [
    '{team} sit {player} after a rough stretch',
    '{player} loses the {role} spot for {team}',
    '{team} turn to {replacement} as {player} moves out of the {role}',
  ],
  regrouping: [
    '{manager} calls a clubhouse meeting to steady {team}',
    '{team} get a stern talk from {manager} after a cold spell',
    '{manager} rallies {team} in the clubhouse',
  ],
  playoffClinch: [
    '{team} punch their postseason ticket',
    'Playoff berth secured for {team}',
    '{team} are bound for the postseason',
  ],
  halfway: [
    '{league} reach halfway with {team} leading the wins column',
    'At the midpoint, {team} have the most wins in {league}',
    '{team} set the pace in wins as {league} reach halfway',
  ],
  halfwayTie: [
    '{league} reach halfway with {leaders} tied in wins',
    '{leaders} share the wins lead at the {league} midpoint',
    'The {league} midpoint finds {leaders} level on wins',
  ],
  seasonPublished: [
    '{league} unveil the new season schedule',
    'A new season is on the calendar for {league}',
    '{league} release their next season slate',
  ],
  leagueClosure: [
    '{league} close their doors after the season',
    'The final chapter for {league} as the league shuts down',
    '{league} wind up operations after the season',
  ],
  teamClosure: [
    '{team} call it a day after the season',
    'The curtain falls on {team} as the club folds',
    '{team} close the books on their final season',
  ],
};

const individualPitchingTemplates = {
  noHitter: ['{player} throws a no-hitter for {team}', 'No-hit gem by {player} of {team}'],
  perfectGame: ['{player} throws a perfect game for {team}', 'Perfect game for {player} of {team}'],
} as const;

interface Input {
  id: string;
  kind: HeadlineTemplateKind;
  teamId: string;
  seasonId: string;
  now: number;
  values?: Record<string, string>;
  links?: readonly HeadlineLink[];
  subject?: HeadlineLink;
  milestone?: boolean;
}

interface HeadlineWrite {
  readonly id: string;
  readonly kind: HeadlineKind;
  readonly teamId?: string | null;
  readonly leagueId?: string | null;
  readonly seasonId?: string | null;
  readonly now: number;
  readonly title: string;
  readonly links: readonly HeadlineLink[];
}

export function headlineTitle(
  kind: HeadlineTemplateKind,
  id: string,
  values: Record<string, string>,
) {
  let hash = 2166136261;
  for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  const variants = templates[kind];
  return variants[hash % variants.length].replace(
    /\{(\w+)\}/g,
    (_, key: string) => values[key] ?? '',
  );
}

export function writeHeadline(db: DatabaseSync, input: HeadlineWrite) {
  db.prepare(
    `INSERT INTO headlines(id,kind,level,team_id,league_id,season_id,created_at,expires_at,title,details)
    VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`,
  ).run(
    input.id,
    input.kind,
    headlineScopeByKind[input.kind],
    input.teamId ?? null,
    input.leagueId ?? null,
    input.seasonId ?? null,
    input.now,
    input.now + headlineLifetime,
    input.title,
    JSON.stringify(
      input.links.map((link) => ({ ...link, path: boxScoreTeamLink(link.path, input.teamId) })),
    ),
  );
}

export function publishHeadline(db: DatabaseSync, input: Input) {
  const team = db
    .prepare(
      `SELECT t.name,d.league_id FROM teams t
    JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
    JOIN seasons s ON s.league_id=l.id
    WHERE t.id=? AND s.id=? AND s.schedule_published=1 AND l.competition_kind='ordinary'`,
    )
    .get(input.teamId, input.seasonId);
  if (!team) return;
  if (
    input.milestone &&
    !db
      .prepare('INSERT INTO headline_milestones(id,season_id) VALUES(?,?) ON CONFLICT DO NOTHING')
      .run(input.id, input.seasonId).changes
  )
    return;
  const values = {
    ...input.values,
    team: String(team.name),
  } as Record<string, string>;
  const title =
    input.subject && (input.kind === 'noHitter' || input.kind === 'perfectGame')
      ? individualPitchingTitle(input.kind, input.id, values)
      : headlineTitle(input.kind, input.id, values);
  writeHeadline(db, {
    id: input.id,
    kind: input.kind,
    teamId: input.teamId,
    leagueId: String(team.league_id),
    seasonId: input.seasonId,
    now: input.now,
    title,
    links: [input.subject ?? teamLink(input.teamId, String(team.name)), ...(input.links ?? [])],
  });
}

function individualPitchingTitle(
  kind: 'noHitter' | 'perfectGame',
  id: string,
  values: Record<string, string>,
) {
  const variants = individualPitchingTemplates[kind];
  let hash = 2166136261;
  for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return variants[hash % variants.length].replace(
    /\{(\w+)\}/g,
    (_, key: string) => values[key] ?? '',
  );
}

export function readHeadlines(
  db: DatabaseSync,
  leagueId?: string,
  now = Date.now(),
  scope: HeadlineScope = leagueId ? 'league' : 'world',
  page = 0,
  teamId?: string,
): Headline[] {
  const safePage =
    Number.isSafeInteger(page) && page >= 0 && Number.isSafeInteger(page * headlinePageSize)
      ? page
      : 0;
  return db
    .prepare(
      `SELECT id,title,created_at,details,team_id FROM headlines
    WHERE expires_at>? AND (
      (?='world' AND level='world') OR
      (?='league' AND (level='league' OR (? IS NOT NULL AND level='team')) AND (? IS NULL OR league_id=?)) OR
      (?='all' AND (? IS NULL OR (level IN ('team','league') AND league_id=?)))
    )
      AND (? IS NULL OR team_id=? OR EXISTS(
        SELECT 1 FROM json_each(headlines.details) link
        WHERE json_extract(link.value,'$.path')=?
      ))
    ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?`,
    )
    .all(
      now,
      scope,
      scope,
      teamId ?? null,
      leagueId ?? null,
      leagueId ?? null,
      scope,
      leagueId ?? null,
      leagueId ?? null,
      teamId ?? null,
      teamId ?? null,
      teamId ? '/teams/' + encodeURIComponent(teamId) : null,
      headlinePageSize + 1,
      safePage * headlinePageSize,
    )
    .map((row) => ({
      id: String(row.id),
      title: String(row.title),
      createdAt: Number(row.created_at),
      links: (JSON.parse(String(row.details)) as HeadlineLink[]).map((link) => ({
        ...link,
        path: boxScoreTeamLink(link.path, row.team_id as string | null),
      })),
    }));
}

export function cleanHeadlines(db: DatabaseSync, now = Date.now()) {
  return Number(db.prepare('DELETE FROM headlines WHERE expires_at<=?').run(now).changes);
}

export function playerLink(id: string, label: string): HeadlineLink {
  return { label, path: '/player/' + encodeURIComponent(id) };
}

export function teamLink(id: string, label: string): HeadlineLink {
  return { label, path: '/teams/' + encodeURIComponent(id) };
}

export function gameLink(leagueId: string, gameId: string): HeadlineLink {
  return {
    label: 'Box score',
    path: `/leagues/${encodeURIComponent(leagueId)}/games/${encodeURIComponent(gameId)}`,
  };
}

export function publicHeadlinePlayerName(db: DatabaseSync, playerId: string) {
  const row = db.prepare('SELECT player FROM players WHERE id=? AND public_known=1').get(playerId);
  if (!row) return undefined;
  const player = JSON.parse(String(row.player)) as {
    name?: string;
    firstName?: string;
    lastName?: string;
    nickname?: string;
  };
  const visible = displayPlayerName({
    ...player,
    name: player.name ?? [player.firstName, player.lastName].filter(Boolean).join(' '),
  });
  return playerDisplayName(visible);
}
