import type { ExhibitionFixture, ExhibitionTeam } from '#models/exhibition';
import type { BattingSide, GameBoxScore, GameLineScore, PlateAppearanceEvent, TeamBoxScore, TeamLineScore } from '#models/game-result';
import { isHit } from '#simulation/rules/play-resolution';

function battingLine(playerId: string) {
  return { playerId, atBats: 0, runs: 0, hits: 0, runsBattedIn: 0, walks: 0, strikeouts: 0 };
}

function teamScore(team: ExhibitionTeam, innings: number) {
  return {
    ...emptyLine(innings),
    fairContacts: 0,
    groundBalls: 0,
    batting: new Map(team.lineup.map(({ id }) => [id, battingLine(id)])),
    pitching: { outs: 0, hits: 0, runs: 0, walks: 0, strikeouts: 0, pitches: 0 },
  };
}

type ScoreAccumulator = ReturnType<typeof teamScore>;

function emptyLine(innings: number) {
  return { innings: Array<number | null>(innings).fill(null), runs: 0, hits: 0, errors: 0 };
}

function snapshotLine({ innings, runs, hits, errors }: ScoreAccumulator): TeamLineScore {
  return { innings: [...innings], runs, hits, errors };
}

export function createScorecard(fixture: ExhibitionFixture) {
  const { regulationInnings: innings } = fixture.rules;
  const teams = { away: teamScore(fixture.away, innings), home: teamScore(fixture.home, innings) };

  function recordPitch(fielding: BattingSide) {
    teams[fielding].pitching.pitches++;
  }

  function record(play: PlateAppearanceEvent) {
    while (teams.away.innings.length < play.inning) {
      teams.away.innings.push(null);
      teams.home.innings.push(null);
    }
    const fielding = play.batting === 'away' ? 'home' : 'away';
    recordPlay(teams[play.batting], teams[fielding], play);
  }

  function lineScore(): GameLineScore {
    return { away: snapshotLine(teams.away), home: snapshotLine(teams.home) };
  }

  function snapshotTeam(score: ScoreAccumulator): TeamBoxScore {
    return {
      ...snapshotLine(score),
      fairContacts: score.fairContacts,
      groundBalls: score.groundBalls,
      batting: [...score.batting.values()].map((line) => ({ ...line })),
      pitching: { ...score.pitching },
    };
  }

  function boxScore(): GameBoxScore {
    return { away: snapshotTeam(teams.away), home: snapshotTeam(teams.home) };
  }

  return { recordPitch, record, lineScore, boxScore };
}

function recordPlay(offense: ScoreAccumulator, defense: ScoreAccumulator, play: PlateAppearanceEvent) {
  const batter = offense.batting.get(play.batterId);
  if (!batter) throw new Error(`Unknown batter ${play.batterId}.`);

  const { atBats, hits, walks, strikeouts, runs, runsBattedIn } = plateAppearanceCredits(play);
  const inningIndex = play.inning - 1;

  batter.atBats += atBats;
  batter.hits += hits;
  batter.walks += walks;
  batter.strikeouts += strikeouts;
  batter.runsBattedIn += runsBattedIn;

  for (const id of play.scoredPlayerIds) {
    const runner = offense.batting.get(id);
    if (!runner) throw new Error(`Unknown scoring runner ${id}.`);
    runner.runs++;
  }

  offense.runs += runs;
  offense.hits += hits;
  if (play.contact) offense.fairContacts++;
  if (play.contact?.kind === 'groundBall') offense.groundBalls++;
  offense.innings[inningIndex] = (offense.innings[inningIndex] ?? 0) + runs;
  defense.pitching.outs += play.outsRecorded;
  defense.pitching.hits += hits;
  defense.pitching.walks += walks;
  defense.pitching.strikeouts += strikeouts;
  defense.pitching.runs += runs;
}

function plateAppearanceCredits({ outcome, scoredPlayerIds }: PlateAppearanceEvent) {
  const walks = Number(outcome === 'walk');
  const runs = scoredPlayerIds.length;
  return {
    atBats: 1 - walks,
    hits: Number(isHit(outcome)),
    walks,
    strikeouts: Number(outcome === 'strikeout'),
    runs,
    runsBattedIn: runs,
  };
}
