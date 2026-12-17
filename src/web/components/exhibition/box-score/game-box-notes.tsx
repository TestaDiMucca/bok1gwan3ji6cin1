import { exhibitionCopy, scoreCopy as copy } from '#copy/en/exhibition';
import { playerSurname } from '#helpers/generation/names';
import { gamePlayers } from '#helpers/game-players';
import type { ExhibitionTeam } from '#models/exhibition';
import type { TeamBoxScore } from '#models/game-result';
import { fieldingNoteLines, type BoxNoteContext } from './fielding-notes.ts';

export function StatValue({ value }: { value?: number | string }) {
  return (
    value ?? (
      <abbr title={copy.unavailableStat} className="unavailable-stat">
        {exhibitionCopy.missing}
      </abbr>
    )
  );
}

const battingStats = [
  'doubles',
  'triples',
  'homeRuns',
  'totalBases',
  'hitByPitch',
  'sacrificeBunts',
  'sacrificeFlies',
  'groundedIntoDoublePlay',
] as const;

function namesFor(team: ExhibitionTeam) {
  return new Map(gamePlayers(team).map((player) => [player.id, playerSurname(player)]));
}

function battingCounts(
  score: TeamBoxScore,
  names: Map<string, string>,
  stat: (typeof battingStats)[number] | 'stolenBases' | 'caughtStealing',
) {
  return score.batting
    .flatMap(({ playerId }) => {
      const count = score.details?.batting[playerId]?.[stat] ?? 0;
      return count > 0 ? [`${names.get(playerId) ?? playerId} ${count}`] : [];
    })
    .join(' · ');
}

export function BattingNotes({ team, score }: { team: ExhibitionTeam; score: TeamBoxScore }) {
  const details = score.details?.batting;
  const risp = score.details?.risp;
  const names = namesFor(team);
  const lines: Note[] = battingStats.map((stat) => [
    copy.notes[stat],
    battingCounts(score, names, stat),
  ]);
  lines.push(
    [
      copy.columns.intentionalWalks,
      score.batting
        .flatMap(({ playerId }) => {
          const count = details?.[playerId]?.intentionalWalks;
          return count ? [`${names.get(playerId) ?? playerId} ${count}`] : [];
        })
        .join(' · '),
    ],
    [copy.notes.scoringPosition, risp?.atBats ? `${risp.hits}–${risp.atBats}` : undefined],
    [copy.notes.leftOnBase, score.details?.leftOnBase],
  );
  return <Notes title={copy.battingNotes} lines={lines} />;
}

export function BaserunningNotes({
  team,
  score,
  context,
}: {
  team: ExhibitionTeam;
  score: TeamBoxScore;
  context?: BoxNoteContext;
}) {
  const names = namesFor(team);
  return (
    <Notes
      title={copy.baserunningNotes}
      lines={[
        [copy.notes.stolenBases, battingCounts(score, names, 'stolenBases')],
        [copy.notes.caughtStealing, battingCounts(score, names, 'caughtStealing')],
        [copy.baserunningPickoffs, runnerPickoffs(names, context)],
      ]}
    />
  );
}

function runnerPickoffs(names: Map<string, string>, context?: BoxNoteContext) {
  const counts = new Map<string, number>();
  for (const incident of context?.result?.incidents ?? []) {
    if (incident.batting !== context?.side || incident.kind !== 'pickoff') continue;
    for (const action of incident.actions ?? []) {
      if (action.type === 'out' && action.from !== 0)
        counts.set(action.runnerId, (counts.get(action.runnerId) ?? 0) + 1);
    }
  }
  return [...counts]
    .flatMap(([id, count]) => (names.has(id) ? [`${names.get(id)} ${count}`] : []))
    .join(' · ');
}

export function PitchingNotes({ score, team }: { score: TeamBoxScore; team: ExhibitionTeam }) {
  const details = score.details?.pitching;
  return (
    <Notes
      title={copy.pitchingNotes}
      lines={[
        [copy.notes.pitchesStrikes, pitchesAndStrikes(team, score)],
        [copy.notes.groundAirOuts, pairedCounts(details?.groundOuts, details?.airOuts)],
        [copy.notes.battersFaced, details?.battersFaced],
        [copy.notes.hitBatters, details?.hitBatters],
        ...(['wildPitches', 'balks', 'pickoffs'] as const).map((stat): Note => [
          copy.columns[stat],
          pitchingIncident(team, score, stat),
        ]),
        [copy.columns.passedBalls, passedBalls(team, score)],
      ]}
    />
  );
}

export function FieldingNotes({
  team,
  score,
  context,
}: {
  team: ExhibitionTeam;
  score: TeamBoxScore;
  context?: BoxNoteContext;
}) {
  return <Notes title={copy.fieldingNotes} lines={fieldingNoteLines(team, score, context)} />;
}

function pitchingIncident(
  team: ExhibitionTeam,
  score: TeamBoxScore,
  stat: 'wildPitches' | 'balks' | 'pickoffs',
) {
  const names = new Map(gamePlayers(team).map((player) => [player.id, playerSurname(player)]));
  const appearances = score.pitchingAppearances ?? [
    { playerId: team.startingPitcher.id, details: score.details?.pitching },
  ];
  return appearances
    .flatMap(({ playerId, details }) => {
      const count = details?.[stat];
      return count ? [`${names.get(playerId) ?? playerId} ${count}`] : [];
    })
    .join(' · ');
}

function passedBalls(team: ExhibitionTeam, score: TeamBoxScore) {
  const names = new Map(gamePlayers(team).map((player) => [player.id, playerSurname(player)]));
  return score.fielding
    ?.filter((line) => line.position === 'C' && (line.passedBalls ?? 0) > 0)
    .map((line) => `${names.get(line.playerId) ?? line.playerId} ${line.passedBalls}`)
    .join(' · ');
}

function pitchesAndStrikes(team: ExhibitionTeam, score: TeamBoxScore) {
  const starter = team.startingPitcher;
  const names = new Map(gamePlayers(team).map((player) => [player.id, playerSurname(player)]));
  const appearances = score.pitchingAppearances ?? [
    { playerId: starter.id, pitches: score.pitching.pitches, details: score.details?.pitching },
  ];
  return appearances
    .flatMap(({ playerId, pitches, details }) => {
      const counts = pairedCounts(pitches, details?.strikes);
      return counts === undefined ? [] : [`${names.get(playerId) ?? playerId} ${counts}`];
    })
    .join(' · ');
}

function pairedCounts(first?: number, second?: number) {
  return first !== undefined && second !== undefined && first + second > 0
    ? `${first}–${second}`
    : undefined;
}

type Note = readonly [label: string, value: number | string | undefined];

function Notes({ title, lines }: { title: string; lines: readonly Note[] }) {
  const visible = lines.filter(([, value]) => Boolean(value));
  if (!visible.length) return null;
  return (
    <div className="game-box-notes">
      <h3>{title}</h3>
      <dl>
        {visible.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
