import { exhibitionCopy, scoreCopy as copy } from '#copy/en/exhibition';
import { playerSurname } from '#helpers/generation/names';
import { gamePlayers } from '#helpers/game-players';
import type { ExhibitionTeam } from '#models/exhibition';
import type { TeamBoxScore } from '#models/game-result';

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
  'stolenBases',
  'caughtStealing',
] as const;

export function BattingNotes({ team, score }: { team: ExhibitionTeam; score: TeamBoxScore }) {
  const details = score.details?.batting;
  const risp = score.details?.risp;
  const names = new Map(gamePlayers(team).map((player) => [player.id, playerSurname(player)]));
  const lines: Note[] = battingStats.map((stat) => [
    copy.notes[stat],
    score.batting
      .flatMap(({ playerId }) => {
        const count = details?.[playerId]?.[stat] ?? 0;
        return count > 0 ? [`${names.get(playerId) ?? playerId} ${count}`] : [];
      })
      .join(' · '),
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
  return <Notes title={copy.battingNotes(team.abbreviation)} lines={lines} />;
}

export function PitchingNotes({ score, team }: { score: TeamBoxScore; team: ExhibitionTeam }) {
  const details = score.details?.pitching;
  return (
    <Notes
      title={copy.pitchingNotes(team.abbreviation)}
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
