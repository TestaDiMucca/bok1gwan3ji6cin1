import { randomInt } from 'node:crypto';
import { randomFor } from '#helpers/generation/selection';
import { freezeCivicSupport } from '#server/world/civic/game-support';
import type { DatabaseSync } from 'node:sqlite';
import { defaultLeagueRules } from '#data/generation/league-defaults';
import { differentiationPolicy } from '#data/differentiation/policy';
import { managerPersonalityTuning } from '#data/simulation/managers/personalities';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { ExhibitionSelection, ExhibitionSetup } from '#models/exhibition-setup';
import type { LeagueRules, LeagueTeamSummary } from '#models/league/league';
import { readSeason, readTeamRoster } from '#server/baseball/league/repository';
import { readSeasonManager } from '#server/baseball/league/managers/assignments';
import { prepareManagerStrategy } from '#server/baseball/league/managers/strategy/repository';
import { frozenParkContext } from '#server/baseball/league/analysis/freeze-game';
import { leagueGameInputs, prepareStartingCard } from '#server/baseball/league/game/game-inputs';
import { readInjuredList } from '#server/baseball/league/workload/injured-list';
import { recentPitchingGames } from '#server/baseball/league/workload/recent-pitching';
import { readRotationWorkload } from '#server/baseball/league/workload/rotation-workload';
import {
  recentLineupWorkload,
  recentLineupWorkloadWithCatching,
} from '#server/baseball/league/workload/lineup-workload';
import { readClubAnalysis } from '#server/baseball/league/analysis/pregame';
import { pitcherBattingExperience } from '#server/baseball/league/game/pitcher-batting-experience';
import { projectRoster } from '#server/baseball/players/readiness/repository';
import { conflict } from '#server/application/management/errors';
import { gameModifierForChoice } from '#simulation/differentiation/game-modifiers';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';

const tuning = leagueTuningProfiles[currentSeasonEngine.tuningProfile];

function rosterForTeam(db: DatabaseSync, id: string) {
  const roster = readTeamRoster(db, id, true);
  if (!roster) return null;
  const branding = db
    .prepare(
      `SELECT t.logo_id AS logoId,t.cap_style AS capStyle,t.jersey_style AS jerseyStyle,
        l.portrait_caps AS portraitCaps FROM teams t
        JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
        WHERE t.id=? AND l.competition_kind='ordinary'`,
    )
    .get(id) as
    | (Pick<LeagueTeamSummary, 'logoId' | 'capStyle' | 'jerseyStyle'> & {
        portraitCaps: number;
      })
    | undefined;
  if (!branding) return null;
  return {
    ...roster,
    team: { ...roster.team, ...branding, portraitCaps: Boolean(branding.portraitCaps) },
    injuredList: readInjuredList(db, id),
  };
}

function supports(roster: NonNullable<ReturnType<typeof rosterForTeam>>, dh: boolean) {
  const card = prepareStartingCard({ roster, gameNumber: 1 }, dh, Boolean(tuning.lineup));
  return card.legal && card.club.lineup.some(({ position }) => position === 'DH') === dh;
}

export function readExhibitionSetup(db: DatabaseSync): ExhibitionSetup {
  const teams = db
    .prepare(
      `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id
      JOIN leagues l ON l.id=d.league_id WHERE l.competition_kind='ordinary' ORDER BY t.name COLLATE NOCASE,t.id`,
    )
    .all()
    .flatMap(({ id }) => {
      const roster = rosterForTeam(db, String(id));
      if (!roster) return [];
      const designatedHitter = supports(roster, true);
      const pitchersBat = supports(roster, false);
      return designatedHitter || pitchersBat
        ? [{ id: roster.team.id, name: roster.team.name, designatedHitter, pitchersBat }]
        : [];
    });
  const designatedHitter = teams.filter((team) => team.designatedHitter).length >= 2;
  const eligible = teams.filter((team) =>
    designatedHitter ? team.designatedHitter : team.pitchersBat,
  );
  if (eligible.length < 2) return { teams, designatedHitter: true };
  const awayIndex = randomInt(eligible.length);
  const homeIndex = randomInt(eligible.length - 1);
  return {
    teams,
    away: eligible[awayIndex].id,
    home: eligible[homeIndex >= awayIndex ? homeIndex + 1 : homeIndex].id,
    designatedHitter,
  };
}

function managedRoster(db: DatabaseSync, id: string, dh: boolean) {
  const roster = rosterForTeam(db, id);
  if (!roster || !supports(roster, dh)) conflict('The selected team can no longer field a lineup.');
  const season = readSeason(db, roster.team.leagueId);
  const manager = season ? readSeasonManager(db, season.id, id) : undefined;
  const projected = season ? projectRoster(db, roster, season.id, {}) : roster;
  const managed = {
    ...projected,
    team: {
      ...projected.team,
      manager: manager ?? null,
      managerAbsent: !manager,
      managerQuirks: manager?.quirks,
      managerQuirkTuning: tuning.managerQuirkTuning,
      managerPersonalityPolicy: managerPersonalityTuning,
      intentionalWalkCareful:
        manager?.quirks?.find((quirk) => quirk.key === 'careful')?.strength ?? 0,
      ...managerResearch(db, id, season?.id),
    },
  };
  return {
    roster: season
      ? prepareManagerStrategy(
          db,
          managed,
          season.id,
          manager,
          tuning.lineup,
          true,
          tuning.managerStrategy,
        )
      : managed,
    gameNumber: 1,
    pitcherBatting: pitcherBattingExperience(db, id),
    pitcherBattingExperienceOnly: roster.team.classification === 'moon',
    nonDhHome: season
      ? (JSON.parse(season.rules) as LeagueRules).designatedHitter === false
      : false,
  };
}

function catching(db: DatabaseSync, id: string, seasonId: string) {
  const { workload, catcherGames } = recentLineupWorkloadWithCatching(
    db,
    id,
    seasonId,
    undefined,
    true,
  );
  return { lineupWorkload: workload, catcherGames };
}

export function freezeWorldTournamentClubs(
  db: DatabaseSync,
  ids: readonly string[],
  designatedHitter: boolean,
) {
  const ownsTransaction = !db.isTransaction;
  if (ownsTransaction) db.exec('BEGIN DEFERRED');
  try {
    const clubs = new Map(
      ids.map((id) => {
        const club = managedRoster(db, id, designatedHitter);
        const season = readSeason(db, club.roster.team.leagueId);
        return [
          id,
          {
            ...club,
            parkContext: frozenParkContext(db, club.roster.team.parkId),
            pitchGames: recentPitchingGames(db, id),
            ...(season &&
              tuning.lineup && {
                ...catching(db, id, season.id),
                ...(tuning.lineup.rotation && {
                  rotationWorkload: readRotationWorkload(db, id, season.id, tuning.lineup.rotation),
                }),
              }),
          },
        ] as const;
      }),
    );
    if (ownsTransaction) db.exec('COMMIT');
    return clubs;
  } catch (error) {
    if (ownsTransaction && db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

function managerResearch(db: DatabaseSync, id: string, seasonId?: string) {
  if (!seasonId) return {};
  const workload = recentLineupWorkload(db, id, seasonId, undefined, true);
  const observations = readClubAnalysis(db, id, seasonId, workload);
  return {
    managerPitchingResearch: Object.fromEntries(
      Object.entries(observations.samples).filter(([, sample]) => sample.role === 'pitcher'),
    ),
    managerResearch: Object.fromEntries(workload.seasonBatting),
  };
}

export function freezeWorldExhibition(
  db: DatabaseSync,
  selection: ExhibitionSelection,
): FrozenGame {
  if (selection.away === selection.home) conflict('Choose two different teams.');
  const ownsTransaction = !db.isTransaction;
  if (ownsTransaction) db.exec('BEGIN DEFERRED');
  try {
    const frozen = prepareWorldGame(db, selection);
    if (ownsTransaction) db.exec('COMMIT');
    return frozen;
  } catch (error) {
    if (ownsTransaction && db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

function prepareWorldGame(db: DatabaseSync, selection: ExhibitionSelection): FrozenGame {
  const away = managedRoster(db, selection.away, selection.designatedHitter);
  const home = managedRoster(db, selection.home, selection.designatedHitter);
  const seed = randomInt(2 ** 32);
  const base = leagueGameInputs({
    away,
    home: { ...home, parkContext: frozenParkContext(db, home.roster.team.parkId) },
    seed,
    lineupSeed: Math.floor(
      randomFor(
        0,
        JSON.stringify([
          'world-exhibition-lineup',
          selection.away,
          selection.home,
          selection.designatedHitter,
        ]),
      )() *
        2 ** 32,
    ),
    phase: 'regular',
    rules: {
      ...defaultLeagueRules,
      regulationInnings: selection.regulationInnings,
      designatedHitter: selection.designatedHitter,
      regularSeasonAutomaticRunner: false,
    },
    tuningProfile: currentSeasonEngine.tuningProfile,
    engine: currentSeasonEngine.engine,
    lineupPolicy: tuning.lineup,
    utilityEnabled: Boolean(
      tuning.v3?.extendedQuirks?.superUtilityFieldingPenalty && tuning.differentiation?.quirks,
    ),
  });
  if (base.pregameForfeit) conflict('The selected team can no longer field a lineup.');
  const fixture = {
    ...base.fixture,
    park: base.fixture.park || exhibitionFixture.park,
    differentiation: tuning.differentiation,
    differentiationPolicy: {
      ...differentiationPolicy,
      newQuirks: tuning.v3?.newQuirks,
      doldrums: tuning.v3?.doldrums,
    },
    gameModifier: undefined,
  };
  const choice = tuning.gameModifiers?.choices.find(({ kind }) => kind === selection.modifier);
  const gameModifier = choice && gameModifierForChoice(fixture, choice);
  if (selection.modifier !== 'none' && !gameModifier)
    conflict('The selected modifier cannot be applied.');
  const frozen = {
    fixture: freezeCivicSupport(db, { ...fixture, gameModifier }, Date.now()),
    pitchers: base.pitchers,
    tuning: base.tuning,
    engine: currentSeasonEngine.engine,
    scorerVersion: currentSeasonEngine.scorerVersion,
  };
  return frozen;
}
