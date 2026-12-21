import type { DatabaseSync } from 'node:sqlite';
import type { ExhibitionTeam, LineupPlayer, Position } from '#models/exhibition';
import type { LeagueRules } from '#models/league/league';
import type { ManagerIdentity } from '#models/league/manager';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { standardV8 } from '#data/simulation/profiles/standard-v8';
import type { SimulationTuning } from '#simulation/models/tuning';
import { tuningForNewGame } from '#data/simulation/season-engine';
import { managerPersonalityTuning } from '#data/simulation/managers/personalities';
import { awardPolicy } from '#data/awards/policy';
import { randomFor } from '#helpers/generation/selection';
import { battingValue } from '#simulation/decisions/managers/manager';
import { continuousOrderCard, generalDhCard } from '#server/baseball/league/game/game-inputs';
import { publishHeadline } from '#server/world/news/headlines';
import { allStarInputs } from './inputs.ts';
import { legalAllStarCard, selectAllStars, type AllStarCard } from './selection.ts';

interface Season {
  id: string;
  league_id: string;
  seed: number;
  number: number;
  display_name: string | null;
  rules: string;
  engine: FrozenGame['engine'];
  scorer_version: FrozenGame['scorerVersion'];
  tuning_profile: string;
  league_name: string;
}
type Inputs = ReturnType<typeof allStarInputs>;
interface Boundary {
  season: Season;
  now: number;
  inputs: Omit<Inputs, 'sources'> & { sources: [string, { park: string; name: string }][] };
}

/** Check the committed calendar, including games hosted by a partner league. */
export function prepareAllStarsForGame(db: DatabaseSync, game: string) {
  const seasons = db
    .prepare(
      `SELECT s.*,l.name AS league_name FROM season_schedule g
    JOIN seasons s ON s.id=g.calendar_season_id JOIN leagues l ON l.id=s.league_id
    WHERE g.id=? AND g.phase='regular' AND l.competition_kind='ordinary'
      AND s.schedule_published=1 AND json_extract(s.rules,'$.allStarGame')=1
      AND NOT EXISTS(SELECT 1 FROM all_star_games a WHERE a.season_id=s.id)`,
    )
    .all(game) as unknown as Season[];
  for (const season of seasons) {
    const boundary = db
      .prepare(
        `SELECT ceil(max(slate)/2.0) AS midpoint FROM season_schedule
      WHERE calendar_season_id=? AND phase='regular'`,
      )
      .get(season.id)?.midpoint;
    if (!boundary) continue;
    const missing = db
      .prepare(
        `SELECT 1 FROM season_schedule g
      LEFT JOIN league_game_results r ON r.game_id=g.id
      WHERE g.calendar_season_id=? AND g.phase='regular' AND g.slate<=? AND r.game_id IS NULL LIMIT 1`,
      )
      .get(season.id, boundary);
    if (missing) continue;
    const now = Number(
      db.prepare('SELECT completed_at FROM league_game_results WHERE game_id=?').get(game)
        ?.completed_at ?? Date.now(),
    );
    const profile: SimulationTuning =
      leagueTuningProfiles[tuningForNewGame(season.engine, season.tuning_profile)];
    const inputs = allStarInputs(
      db,
      season.id,
      season.league_id,
      now,
      profile.lineup?.rotation ?? standardV8.lineup.rotation,
      (JSON.parse(season.rules) as LeagueRules).designatedHitter,
    );
    const evidence: Boundary = { season, now, inputs: { ...inputs, sources: [...inputs.sources] } };
    attemptAllStars(db, evidence);
  }
}

export function retryAllStars(db: DatabaseSync, id: string) {
  const row = db
    .prepare(
      `SELECT a.selections FROM all_star_games a
    JOIN seasons s ON s.id=a.season_id
    WHERE a.id=? AND a.status='pending' AND s.schedule_published=1`,
    )
    .get(id);
  if (!row) return;
  const boundary = JSON.parse(String(row.selections)) as Boundary;
  db.prepare("DELETE FROM all_star_games WHERE id=? AND status='pending'").run(id);
  attemptAllStars(db, boundary);
}

function attemptAllStars(db: DatabaseSync, boundary: Boundary) {
  const { season, now } = boundary;
  db.exec('SAVEPOINT all_star_selection');
  try {
    freezeAllStars(db, season, now, {
      ...boundary.inputs,
      sources: new Map(boundary.inputs.sources),
    });
    db.exec('RELEASE all_star_selection');
  } catch (error) {
    db.exec('ROLLBACK TO all_star_selection; RELEASE all_star_selection');
    db.prepare(
      `INSERT INTO all_star_games(season_id,id,status,reason,selections)
      VALUES(?,?,'pending',?,?)`,
    ).run(
      season.id,
      `all-star-${season.id}`,
      error instanceof Error ? error.message : 'Selection failed.',
      JSON.stringify(boundary),
    );
  }
}

function freezeAllStars(db: DatabaseSync, season: Season, now: number, inputs: Inputs) {
  const rules = JSON.parse(season.rules) as LeagueRules;
  const { candidates, managers, sources, sideNames } = inputs;
  const original = selectAllStars(candidates, rules.designatedHitter);
  const ids = (cards: readonly AllStarCard[]) =>
    cards.flatMap((c) => [...c.batters, ...c.pitchers]);
  const originals = new Set(ids(original));
  const active = selectAllStars(candidates, rules.designatedHitter, true, originals);
  const selections = {
    policy: 'all-star-v1',
    original,
    active,
    managers: managers.slice(0, 2).map(({ team, manager }) => ({ team, id: manager.id })),
    evidence: {
      seasonId: season.id,
      cutoff: now,
      seed: season.seed,
      engine: season.engine,
      profile: tuningForNewGame(season.engine, season.tuning_profile),
      valuation: inputs.valuation,
      rules,
      standings: inputs.standings,
      candidates: candidates.map(
        ({ id, team, side, batting, fielding, pitching, outs, available, startReady }) => ({
          id,
          team,
          side,
          batting,
          fielding,
          pitching,
          outs,
          available,
          startReady,
        }),
      ),
    },
  };
  const id = `all-star-${season.id}`;
  const reason =
    managers.length < 2
      ? 'Two managers are required.'
      : active.some(
            (card) =>
              !legalAllStarCard(card, rules.designatedHitter) ||
              candidates.find((p) => p.id === card.pitchers[0])?.startReady === false,
          )
        ? 'A legal card, a rested starter and two pitchers are required for each side.'
        : undefined;
  const insert = db.prepare(`INSERT INTO all_star_games
    (season_id,id,status,reason,selections,frozen,cursor,snapshot) VALUES(?,?,?,?,?,?,0,?)`);
  if (reason) insert.run(season.id, id, 'skipped', reason, JSON.stringify(selections), null, null);
  else {
    const profile = tuningForNewGame(season.engine, season.tuning_profile);
    const tuning = leagueTuningProfiles[profile];
    const byId = new Map(candidates.map((p) => [p.id, p]));
    const makeTeam = (side: 0 | 1): ExhibitionTeam => {
      const card = active[side];
      const manager = managers[side];
      const lineup: LineupPlayer[] = Object.entries(card.field)
        .map(([position, player]) => ({
          ...byId.get(player!)!.bat!,
          position: position as Position,
        }))
        .sort((a, b) => battingValue(b) - battingValue(a) || a.id.localeCompare(b.id));
      const pitchers = card.pitchers.map((p) => byId.get(p)!.arm!);
      const starter = pitchers[0];
      if (!rules.designatedHitter) {
        const { id, name, bats, battingProfile, traits } = starter;
        lineup.push({ ...starter, id, name, bats, battingProfile, traits, position: 'P' });
      }
      const used = new Set(lineup.map((p) => p.id));
      let team: ExhibitionTeam = {
        id: `${id}:${side}`,
        leagueId: season.league_id,
        name: sideNames[side],
        abbreviation: side === 0 ? 'AS1' : 'AS2',
        lineup,
        startingPitcher: starter,
        manager: manager.manager as ManagerIdentity,
        managerQuirks: [
          { key: 'shortLeash', strength: 1 },
          { key: 'tinker', strength: 1 },
        ],
        managerPersonalityPolicy: managerPersonalityTuning,
        managerQuirkTuning: tuning.managerQuirkTuning,
        available: {
          bench: card.batters.filter((p) => !used.has(p)).map((p) => byId.get(p)!.bat!),
          relief: pitchers.slice(1),
        },
      };
      if (rules.generalDesignatedHitter && tuning.staff)
        team = generalDhCard(team, { bullpen: [] }, new Map(), tuning.staff);
      if (rules.continuousBattingOrder) team = continuousOrderCard(team);
      return team;
    };
    const away = makeTeam(0);
    const home = makeTeam(1);
    const seed = Math.floor(randomFor(season.seed, id)() * 2 ** 32);
    const frozen: FrozenGame = {
      engine: season.engine,
      scorerVersion: season.scorer_version,
      tuningProfile: profile,
      tuning: { ...tuning, injuries: undefined },
      pitchers: {
        away: byId.get(active[0].pitchers[0])!.arm!.repertoire,
        home: byId.get(active[1].pitchers[0])!.arm!.repertoire,
      },
      fixture: {
        seed,
        away,
        home,
        park: sources.get(managers[1].team)?.park ?? '',
        differentiation: { modifiers: false, quirks: false },
        rules: {
          regulationInnings: rules.regulationInnings,
          mercyRule: rules.mercyRule,
          designatedHitter: rules.designatedHitter,
          generalDesignatedHitter: rules.generalDesignatedHitter,
          continuousBattingOrder: rules.continuousBattingOrder,
          automaticRunner: rules.regularSeasonAutomaticRunner,
          emergencyPitchingMargin: rules.emergencyPitchingMargin,
          disengagementLimit: rules.disengagementLimit,
        },
      },
    };
    insert.run(
      season.id,
      id,
      'playing',
      null,
      JSON.stringify(selections),
      JSON.stringify(frozen),
      JSON.stringify(createPlayback(frozen).snapshot()),
    );
  }
  const recipients = new Set([...originals, ...ids(active)]);
  const award = db.prepare(`INSERT INTO season_awards
    (season_id,category,slot,recipient_type,recipient_id,context,evidence,reason)
    VALUES(?,'allStar',?,'player',?,?,?,NULL) ON CONFLICT DO NOTHING`);
  const modifier = db.prepare(`INSERT INTO award_modifiers(player_id,season_id,remaining_innings)
    VALUES(?,?,?) ON CONFLICT(player_id,season_id) DO UPDATE SET remaining_innings=excluded.remaining_innings`);
  const context = JSON.stringify({
    seasonId: season.id,
    seasonName: season.display_name ?? String(season.number),
    seasonNumber: season.number,
    leagueId: season.league_id,
    leagueName: season.league_name,
  });
  for (const player of recipients) {
    const teamId = candidates.find((p) => p.id === player)?.team;
    const playerContext = JSON.stringify({
      ...JSON.parse(context),
      ...(teamId && {
        teamId,
        teamName: sources.get(teamId)?.name,
      }),
    });
    if (
      !award.run(
        season.id,
        player,
        player,
        playerContext,
        JSON.stringify({
          policy: selections.policy,
          selectedAt: now,
          replacement: !originals.has(player),
        }),
      ).changes
    )
      continue;
    modifier.run(player, season.id, awardPolicy.innings);
  }
  if (recipients.size && managers[0])
    publishHeadline(db, {
      id: `award/${season.id}/all-stars`,
      kind: 'allStarSelection',
      teamId: managers[0].team,
      seasonId: season.id,
      now,
      milestone: true,
      values: { league: season.league_name },
    });
}
