import type { DatabaseSync } from 'node:sqlite';
import type { ExhibitionTeam } from '#models/exhibition';
import type { GameBoxScore, TeamBoxScore } from '#models/game-result';
import type { ManagerQuirkKey } from '#models/manager-quirks';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import { playedInnings } from '#server/baseball/league/analysis/postgame';

const rounded = (value: number) => Number(value.toFixed(4));
const rate = (value: number, count: number) => (count ? rounded(value / count) : null);
export function distribution(values: readonly number[]) {
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
  const percentile = (fraction: number) => {
    if (!sorted.length) return null;
    const at = (sorted.length - 1) * fraction;
    const low = Math.floor(at);
    return rounded(sorted[low] + (sorted[Math.ceil(at)] - sorted[low]) * (at - low));
  };
  return {
    count: sorted.length,
    min: percentile(0),
    p10: percentile(0.1),
    p25: percentile(0.25),
    median: percentile(0.5),
    p75: percentile(0.75),
    p90: percentile(0.9),
    max: percentile(1),
  };
}

interface Batting {
  clubId: string;
  pa: number;
  ab: number;
  hits: number;
  walks: number;
  hbp: number;
  sf: number;
  tb: number;
  homers: number;
  strikeouts: number;
}
interface Pitching {
  clubId: string;
  outs: number;
  bf: number;
  earned: number;
  strikeouts: number;
  walks: number;
}
interface Club {
  games: number;
  wins: number;
  runs: number;
  allowed: number;
}
interface Moves {
  openingChanges: number;
  tacticalMoves: number;
  substitutions: number;
  mandatoryChanges: number;
}
interface Manager extends Moves {
  games: number;
  wins: number;
  ids: Set<string>;
}
type Forms = Record<
  'hot' | 'cold' | 'aggressive' | 'awareness' | 'indifferent' | 'doldrums',
  { starts: number; activeInnings: number }
>;
const blankMoves = (): Moves => ({
  openingChanges: 0,
  tacticalMoves: 0,
  substitutions: 0,
  mandatoryChanges: 0,
});
const blankForms = (): Forms => ({
  hot: { starts: 0, activeInnings: 0 },
  cold: { starts: 0, activeInnings: 0 },
  aggressive: { starts: 0, activeInnings: 0 },
  awareness: { starts: 0, activeInnings: 0 },
  indifferent: { starts: 0, activeInnings: 0 },
  doldrums: { starts: 0, activeInnings: 0 },
});

export function createCalibrationDistributions() {
  const batting = new Map<string, Batting>();
  const pitching = new Map<string, Pitching>();
  const clubs = new Map<string, Club>();
  const managers = new Map<ManagerQuirkKey | 'neutral', Manager>();
  const forms = {
    player: blankForms(),
    team: blankForms(),
    playerInnings: 0,
    teamInnings: 0,
    pepTalkPlayers: 0,
    rarePlayers: new Set<string>(),
  };
  const previousStates = new Map<string, number>();

  function record(
    frozen: FrozenGame,
    box: GameBoxScore,
    homers: Readonly<Record<string, number>>,
    moves: Readonly<Record<'away' | 'home', Moves>>,
  ) {
    const innings = playedInnings({ ...box, plays: [] });
    for (const side of ['away', 'home'] as const) {
      const team = frozen.fixture[side];
      const other = box[side === 'away' ? 'home' : 'away'];
      const club = clubs.get(team.id) ?? { games: 0, wins: 0, runs: 0, allowed: 0 };
      club.games++;
      club.wins += Number(box[side].runs > other.runs);
      club.runs += box[side].runs;
      club.allowed += other.runs;
      clubs.set(team.id, club);
      recordBatting(batting, team, box[side], homers);
      recordPitching(pitching, team.id, box[side]);
      recordManagers(managers, team, moves[side], box[side].runs > other.runs);
      recordForms(forms, previousStates, frozen, side, innings);
    }
  }

  function report(db: DatabaseSync) {
    const qualifiedBatters = [...batting.values()].filter(
      (line) => line.pa >= 3.1 * clubs.get(line.clubId)!.games,
    );
    const qualifiedPitchers = [...pitching.values()].filter(
      (line) => line.outs >= 3 * clubs.get(line.clubId)!.games,
    );
    const reliefSample = [...pitching.values()].filter(
      (line) => line.outs >= 90 && line.outs < 3 * clubs.get(line.clubId)!.games,
    );
    const workloadInjuries = Number(
      db
        .prepare(
          "SELECT coalesce(sum(json_array_length(v.review,'$.injuries')),0) AS total FROM game_club_reviews v JOIN scheduled_games g ON g.id=v.game_id WHERE g.phase='regular'",
        )
        .get()?.total,
    );
    return {
      qualifications: {
        batters: 'PA >= 3.1 × club games',
        pitchers: 'IP >= club games',
        otherPitchers: 'IP >= 30 and below pitcher qualification',
      },
      qualifiedBatters: batterDistributions(qualifiedBatters),
      qualifiedPitchers: pitcherDistributions(qualifiedPitchers),
      otherPitchers: pitcherDistributions(reliefSample),
      clubs: {
        runsPerGame: distribution([...clubs.values()].map((club) => club.runs / club.games)),
        winPercentage: distribution([...clubs.values()].map((club) => club.wins / club.games)),
        runDifferentialPerGame: distribution(
          [...clubs.values()].map((club) => (club.runs - club.allowed) / club.games),
        ),
      },
      managers: [...managers].map(([personality, line]) => ({
        personality,
        distinctManagers: line.ids.size,
        clubGames: line.games,
        winRate: rate(line.wins, line.games),
        openingChangesPerGame: rate(line.openingChanges, line.games),
        tacticalMovesPerGame: rate(line.tacticalMoves, line.games),
        substitutionsPerGame: rate(line.substitutions, line.games),
        mandatoryChangesPerGame: rate(line.mandatoryChanges, line.games),
      })),
      modifiers: {
        player: formRates(forms.player, forms.playerInnings),
        team: formRates(forms.team, forms.teamInnings),
        playerInnings: rounded(forms.playerInnings),
        teamInnings: rounded(forms.teamInnings),
        pepTalkPlayerGames: forms.pepTalkPlayers,
      },
      workloadInjuries,
      rarePlayersObserved: forms.rarePlayers.size,
    };
  }
  return { record, report };
}

function recordBatting(
  lines: Map<string, Batting>,
  team: ExhibitionTeam,
  box: TeamBoxScore,
  homers: Readonly<Record<string, number>>,
) {
  for (const batter of box.batting) {
    const extras = box.details?.batting[batter.playerId];
    const line = lines.get(batter.playerId) ?? {
      clubId: team.id,
      pa: 0,
      ab: 0,
      hits: 0,
      walks: 0,
      hbp: 0,
      sf: 0,
      tb: 0,
      homers: 0,
      strikeouts: 0,
    };
    line.pa += extras?.plateAppearances ?? batter.atBats + batter.walks;
    line.ab += batter.atBats;
    line.hits += batter.hits;
    line.walks += batter.walks;
    line.hbp += extras?.hitByPitch ?? 0;
    line.sf += extras?.sacrificeFlies ?? 0;
    line.tb += extras?.totalBases ?? batter.hits;
    line.homers += homers[batter.playerId] ?? 0;
    line.strikeouts += batter.strikeouts;
    lines.set(batter.playerId, line);
  }
}
function recordPitching(lines: Map<string, Pitching>, clubId: string, box: TeamBoxScore) {
  for (const arm of box.pitchingAppearances ?? []) {
    const line = lines.get(arm.playerId) ?? {
      clubId,
      outs: 0,
      bf: 0,
      earned: 0,
      strikeouts: 0,
      walks: 0,
    };
    line.outs += arm.outs;
    line.bf += arm.details.battersFaced;
    line.earned += arm.details.earnedRuns ?? arm.runs;
    line.strikeouts += arm.strikeouts;
    line.walks += arm.walks;
    lines.set(arm.playerId, line);
  }
}
function recordManagers(
  lines: Map<ManagerQuirkKey | 'neutral', Manager>,
  team: ExhibitionTeam,
  moves: Moves,
  won: boolean,
) {
  const keys: readonly (ManagerQuirkKey | 'neutral')[] = team.managerQuirks?.length
    ? team.managerQuirks.map(({ key }) => key)
    : ['neutral'];
  for (const key of keys) {
    const line = lines.get(key) ?? { ...blankMoves(), games: 0, wins: 0, ids: new Set<string>() };
    line.ids.add(team.id);
    line.games++;
    line.wins += Number(won);
    for (const field of [
      'openingChanges',
      'tacticalMoves',
      'substitutions',
      'mandatoryChanges',
    ] as const)
      line[field] += moves[field];
    lines.set(key, line);
  }
}
function recordForms(
  forms: {
    player: Forms;
    team: Forms;
    playerInnings: number;
    teamInnings: number;
    pepTalkPlayers: number;
    rarePlayers: Set<string>;
  },
  previous: Map<string, number>,
  frozen: FrozenGame,
  side: 'away' | 'home',
  innings: number,
) {
  const team = frozen.fixture[side];
  const subjects = frozen.analysis?.[side].subjects ?? {};
  for (const [id, subject] of Object.entries(subjects)) {
    const isTeam = id === 'team';
    if (isTeam) forms.teamInnings += innings;
    else forms.playerInnings += innings;
    recordSubjectForms(
      isTeam ? forms.team : forms.player,
      previous,
      team.id,
      id,
      subject.modifiers,
      innings,
    );
  }

  const players = [
    ...team.lineup,
    team.startingPitcher,
    ...(team.available?.bench ?? []),
    ...(team.available?.relief ?? []),
  ];
  const unique = new Map(players.map((player) => [player.id, player]));
  for (const player of unique.values()) {
    forms.pepTalkPlayers += Number(Boolean(player.pepTalk));
    if (player.quirks?.some(({ key }) => key !== 'loveForTheGame'))
      forms.rarePlayers.add(player.id);
  }
}
function batterDistributions(lines: readonly Batting[]) {
  return {
    ops: distribution(
      lines.map(
        (line) =>
          (line.hits + line.walks + line.hbp) /
            Math.max(1, line.ab + line.walks + line.hbp + line.sf) +
          line.tb / Math.max(1, line.ab),
      ),
    ),
    homeRunRate: distribution(lines.map((line) => line.homers / line.pa)),
    strikeoutRate: distribution(lines.map((line) => line.strikeouts / line.pa)),
    walkRate: distribution(lines.map((line) => line.walks / line.pa)),
  };
}
function pitcherDistributions(lines: readonly Pitching[]) {
  return {
    era: distribution(lines.map((line) => (line.earned * 27) / Math.max(1, line.outs))),
    strikeoutRate: distribution(lines.map((line) => line.strikeouts / Math.max(1, line.bf))),
    walkRate: distribution(lines.map((line) => line.walks / Math.max(1, line.bf))),
  };
}
function formRates(forms: Forms, innings: number) {
  return Object.fromEntries(
    Object.entries(forms).map(([kind, value]) => [
      kind,
      {
        ...value,
        activeInnings: rounded(value.activeInnings),
        dutyCycle: rate(value.activeInnings, innings),
      },
    ]),
  );
}

function recordSubjectForms(
  forms: Forms,
  previous: Map<string, number>,
  clubId: string,
  id: string,
  modifiers: readonly import('#models/differentiation').TemporaryModifier[],
  innings: number,
) {
  for (const modifier of modifiers) {
    if (modifier.kind === 'award') continue;
    const target = forms[modifier.kind];
    target.activeInnings += Math.min(innings, modifier.remainingInnings);
    const key = `${clubId}/${id}/${modifier.kind}`;
    target.starts += Number(modifier.remainingInnings > (previous.get(key) ?? 0));
    const remaining = Math.max(0, modifier.remainingInnings - innings);
    if (remaining) previous.set(key, remaining);
    else previous.delete(key);
  }
  for (const kind of ['hot', 'cold', 'aggressive', 'awareness', 'indifferent', 'doldrums'])
    if (!modifiers.some((modifier) => modifier.kind === kind))
      previous.delete(`${clubId}/${id}/${kind}`);
}
