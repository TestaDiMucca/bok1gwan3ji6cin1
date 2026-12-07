import { exhibitionCopy, scoreCopy as copy } from '#copy/en/exhibition';
import { playerSurname } from '#helpers/generation/names';
import type { ExhibitionTeam } from '#models/exhibition';
import type { TeamBoxScore } from '#models/game-result';

export function StatValue({ value }: { value?: number | string }) {
  return value ?? <abbr title={copy.unavailableStat} className="unavailable-stat">{exhibitionCopy.missing}</abbr>;
}

const battingStats = [
  'doubles', 'triples', 'homeRuns', 'totalBases', 'hitByPitch', 'sacrificeBunts', 'sacrificeFlies',
  'groundedIntoDoublePlay', 'stolenBases', 'caughtStealing',
] as const;

export function BattingNotes({ team, score }: { team: ExhibitionTeam; score: TeamBoxScore }) {
  const details = score.details?.batting;
  const risp = score.details?.risp;
  return <div className="game-box-notes">
    <h3>{copy.battingNotes(team.abbreviation)}</h3>
    <dl>
      {battingStats.map((stat) => {
        const players = team.lineup.flatMap((player) => {
          const count = details?.[player.id]?.[stat] ?? 0;
          return count > 0 ? [`${playerSurname(player)} ${count}`] : [];
        });
        const tracked = details && Object.values(details).some((line) => line[stat] !== undefined);
        const value = players.length ? players.join(' · ') : tracked ? 0 : undefined;
        return <div key={stat}><dt>{copy.notes[stat]}</dt><dd><StatValue value={value} /></dd></div>;
      })}
      <div><dt>{copy.notes.scoringPosition}</dt><dd><StatValue value={risp ? `${risp.hits}–${risp.atBats}` : undefined} /></dd></div>
      <div><dt>{copy.notes.leftOnBase}</dt><dd><StatValue value={score.details?.leftOnBase} /></dd></div>
    </dl>
  </div>;
}

export function PitchingNotes({ score, abbreviation }: { score: TeamBoxScore; abbreviation: string }) {
  const details = score.details?.pitching;
  const strikes = details?.strikes;
  const groundOuts = details?.groundOuts;
  return <div className="game-box-notes">
    <h3>{copy.pitchingNotes(abbreviation)}</h3>
    <dl>
      <div><dt>{copy.notes.pitchesStrikes}</dt><dd><StatValue value={strikes === undefined ? undefined : `${score.pitching.pitches}–${strikes}`} /></dd></div>
      <div><dt>{copy.notes.groundAirOuts}</dt><dd><StatValue value={groundOuts === undefined ? undefined : `${groundOuts}–${details?.airOuts}`} /></dd></div>
      <div><dt>{copy.notes.battersFaced}</dt><dd><StatValue value={details?.battersFaced} /></dd></div>
      <div><dt>{copy.notes.hitBatters}</dt><dd><StatValue value={details?.hitBatters} /></dd></div>
    </dl>
  </div>;
}
