import type { DatabaseSync } from 'node:sqlite';
import type { ExhibitionTeam, Player } from '#models/exhibition';
import type { TeamBoxScore } from '#models/game-result';
import type { PlayerQuirk } from '#models/differentiation';
import { careerTotals, gameCredits } from '#server/baseball/league/stats/career/career-totals';
import { gamePlayers } from '#helpers/game-players';
import type { ScoutingInput } from './valuation.ts';
import { projectTimeSkills, type SkillOverrides } from '#server/baseball/players/time/projection';

interface GameRow {
  readonly season_id: string;
  readonly away_season_id: string | null;
  readonly inputs: string;
  readonly box_score: string;
  readonly home_runs_by_batter: string;
}
type Profile = Player & { readonly quirks?: readonly PlayerQuirk[] };
type Entry = { totals: ReturnType<typeof careerTotals>; profile?: Profile; played?: boolean };

export interface ScoutingInputSnapshot {
  gameIds: string[];
  rosterIds: string[];
  profiles: { id: string; player: Profile; readiness: number; overrides: SkillOverrides }[];
}

export function seasonScoutingInputs(
  db: DatabaseSync,
  seasonId: string,
  snapshot?: ScoutingInputSnapshot,
): ScoutingInput[] {
  const entries = new Map<string, Entry>();
  const current = snapshot
    ? []
    : db
        .prepare(
          `SELECT p.id,p.player FROM club_roster p JOIN teams t ON t.id=p.team_id
    JOIN divisions d ON d.id=t.division_id JOIN seasons s ON s.league_id=d.league_id
    WHERE s.id=? AND p.retired=0`,
        )
        .all(seasonId);
  for (const row of current)
    entries.set(String(row.id), {
      totals: careerTotals(),
      profile: JSON.parse(String(row.player)),
    });
  if (snapshot) {
    const profiles = new Map(snapshot.profiles.map((profile) => [profile.id, profile.player]));
    for (const id of snapshot.rosterIds)
      entries.set(id, { totals: careerTotals(), profile: profiles.get(id) });
  }
  const rows = db
    .prepare(
      `SELECT g.season_id,g.away_season_id,run.inputs,r.box_score,r.home_runs_by_batter
    FROM season_schedule g JOIN league_game_results r ON r.game_id=g.id
    JOIN league_game_runs run ON run.game_id=g.id
    WHERE g.calendar_season_id=? AND g.phase='regular' AND r.counts_stats=1
      AND (? IS NULL OR g.id IN (SELECT value FROM json_each(?)))
    ORDER BY g.slate,g.calendar_slot,g.id`,
    )
    .all(
      seasonId,
      snapshot ? JSON.stringify(snapshot.gameIds) : null,
      snapshot ? JSON.stringify(snapshot.gameIds) : null,
    ) as unknown as GameRow[];
  for (const row of rows) addGame(entries, row, seasonId);
  // Current authored profiles take precedence over frozen runtime projections.
  const profiles = snapshot
    ? []
    : db
        .prepare(
          `SELECT p.id,p.player,coalesce(r.readiness,0) AS readiness,t.overrides FROM players p
      LEFT JOIN player_readiness r ON r.player_id=p.id LEFT JOIN player_time t ON t.player_id=p.id
      WHERE p.id IN (SELECT value FROM json_each(?))`,
        )
        .all(JSON.stringify([...entries.keys()]));
  for (const row of profiles)
    entries.get(String(row.id))!.profile = projectTimeSkills(
      JSON.parse(String(row.player)) as Profile,
      Number(row.readiness),
      JSON.parse(String(row.overrides ?? '{}')) as SkillOverrides,
    );
  if (snapshot)
    for (const row of snapshot.profiles) {
      const entry = entries.get(row.id);
      if (entry) entry.profile = projectTimeSkills(row.player, row.readiness, row.overrides);
    }
  return [...entries].map(([playerId, { totals, profile, played }]) => ({
    playerId,
    totals: { ...totals.read(), ...(!played && { fieldingAvailability: 'recorded' as const }) },
    traits: profile?.traits,
    quirks: profile?.quirks,
  }));
}

function addGame(entries: Map<string, Entry>, row: GameRow, seasonId: string) {
  const frozen = JSON.parse(row.inputs) as {
    fixture: { away: ExhibitionTeam; home: ExhibitionTeam };
    engine?: number;
  };
  const boxes = JSON.parse(row.box_score) as { away: TeamBoxScore; home: TeamBoxScore };
  const homers = JSON.parse(row.home_runs_by_batter) as Record<string, number>;
  for (const side of ['away', 'home'] as const) {
    const creditedSeason = side === 'away' ? (row.away_season_id ?? row.season_id) : row.season_id;
    if (creditedSeason !== seasonId) continue;
    const club = frozen.fixture?.[side];
    const box = boxes[side];
    if (!club || !box?.batting) continue;
    addClub(
      entries,
      club,
      box,
      boxes[side === 'away' ? 'home' : 'away'],
      homers,
      frozen.engine ?? 1,
    );
  }
}

function addClub(
  entries: Map<string, Entry>,
  club: ExhibitionTeam,
  box: TeamBoxScore,
  opponents: TeamBoxScore,
  homers: Record<string, number>,
  engine: number,
) {
  const ids = new Set([
    ...box.batting.map(({ playerId }) => playerId),
    ...(box.fielding ?? []).map(({ playerId }) => playerId),
    ...(box.pitchingAppearances?.map(({ playerId }) => playerId) ?? [club.startingPitcher.id]),
  ]);
  const allowed = opponents.batting.reduce((sum, { playerId }) => sum + (homers[playerId] ?? 0), 0);
  const profiles = new Map(gamePlayers(club).map((player) => [player.id, player]));
  for (const id of ids) {
    const entry = entries.get(id) ?? { totals: careerTotals(), profile: profiles.get(id) };
    entry.totals.add(
      gameCredits(box, id, club.startingPitcher.id, {
        homers: homers[id] ?? 0,
        homeRunsAllowed: allowed,
        engine,
      }),
    );
    entry.played = true;
    entries.set(id, entry);
  }
}
