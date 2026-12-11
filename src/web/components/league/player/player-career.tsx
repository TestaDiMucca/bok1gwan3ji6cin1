import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { teamPath } from '#api/league-path';
import { TabBlock } from '#components/layout/tab-block';
import { SegmentedFilter, SwitchField } from '#components/ui/controls';
import { leagueCopy as copy } from '#copy/en/league';
import {
  battingAverage,
  earnedRunAverage,
  formatInnings,
  onBasePercentage,
  onBasePlusSlugging,
  sluggingPercentage,
  whip,
} from '#helpers/statistics/stat-rates';
import { useLeagueId } from '#hooks/use-league-scope';
import type { GamePhase } from '#models/league/league';
import type {
  CareerBatting,
  CareerSeasonStats,
  CareerTotals,
  PlayerCareerStats,
  SeasonFielding,
} from '#models/league/league-stats';
import { rate, StatTable } from './league-stats.tsx';

type Category = 'batting' | 'fielding' | 'pitching';

const battingColumns = [
  'team',
  'games',
  'plateAppearances',
  'atBats',
  'runs',
  'hits',
  'doubles',
  'triples',
  'homeRuns',
  'runsBattedIn',
  'walks',
  'intentionalWalks',
  'strikeouts',
  'hitByPitch',
  'sacrificeBunts',
  'sacrificeFlies',
  'groundedIntoDoublePlay',
  'stolenBases',
  'caughtStealing',
  'totalBases',
  'average',
  'onBase',
  'slugging',
  'ops',
] as const;
const extraBattingColumns = [
  'team',
  'games',
  'plateAppearances',
  'atBats',
  'ops',
  'leftOnBase',
  'rispAverage',
  'groundedIntoDoublePlay',
  'sacrificeBunts',
  'sacrificeFlies',
  'totalBases',
] as const;
const extraPitchingColumns = [
  'team',
  'games',
  'inningsPitched',
  'era',
  'whip',
  'wildPitches',
  'gamesFinished',
  'completeGames',
  'shutouts',
  'noHitters',
  'perfectGames',
  'pitchesPerAppearance',
  'strikePercentage',
  'strikeoutsPerNine',
  'walksPerNine',
] as const;

const pitchingColumns = [
  'team',
  'games',
  'starts',
  'wins',
  'losses',
  'saves',
  'holds',
  'inningsPitched',
  'hits',
  'runs',
  'earnedRuns',
  'homeRunsAllowed',
  'walks',
  'strikeouts',
  'hitBatters',
  'battersFaced',
  'pitches',
  'strikes',
  'groundOuts',
  'airOuts',
  'wildPitches',
  'balks',
  'pickoffs',
  'whip',
  'era',
] as const;
const fieldingColumns = [
  'team',
  'position',
  'games',
  'starts',
  'defensiveInnings',
  'putouts',
  'assists',
  'errors',
  'doublePlays',
  'passedBalls',
  'totalChances',
  'fieldingPercentage',
] as const;

export function PlayerCareer({ player }: { player: PlayerCareerStats }) {
  const [extra, setExtra] = useState(false);
  const [phase, selectPhase] = useState<GamePhase>('regular');
  const [category, selectCategory] = useState<Category>(
    player.position === 'P' ? 'pitching' : 'batting',
  );
  const rows = player.seasons.filter((row) => row.phase === phase);
  const total = player.totals[phase];
  const available = {
    batting: Boolean(total.batting),
    fielding: total.fielding.length > 0,
    pitching: Boolean(total.pitching),
  };
  const postseasonTotals = player.totals.postseason;
  const hasPostseasonStats =
    Boolean(postseasonTotals.batting || postseasonTotals.pitching) ||
    postseasonTotals.fielding.length > 0;
  const selected = available[category]
    ? category
    : (['batting', 'fielding', 'pitching'] as const).find((entry) => available[entry]);
  return (
    <section className="player-career" aria-label={copy.careerStats}>
      <TabBlock
        label={copy.careerStats}
        selected={selected}
        onSelect={selectCategory}
        controls={
          <SegmentedFilter
            label={copy.seasonScope}
            value={phase}
            change={selectPhase}
            options={[
              { value: 'regular', label: copy.regularSeason },
              {
                value: 'postseason',
                label: copy.careerPostseason,
                disabled: !hasPostseasonStats,
              },
            ]}
          />
        }
        trailingControls={
          selected !== 'fielding' && (
            <SwitchField checked={extra} label={copy.extraStats} onChange={setExtra} />
          )
        }
        tabs={[
          {
            id: 'batting',
            label: copy.battingStats,
            disabled: !available.batting,
            content: <BattingHistory rows={rows} total={total.batting} extra={extra} />,
          },
          {
            id: 'fielding',
            label: copy.fieldingStats,
            disabled: !available.fielding,
            content: <FieldingHistory rows={rows} total={total} />,
          },
          {
            id: 'pitching',
            label: copy.pitchingStats,
            disabled: !available.pitching,
            content: <PitchingHistory rows={rows} total={total} extra={extra} />,
          },
        ]}
      />
      {!selected && <p>{copy.noStats}</p>}
    </section>
  );
}

function BattingHistory({
  rows,
  total,
  extra,
}: {
  rows: readonly CareerSeasonStats[];
  total: CareerTotals['batting'];
  extra: boolean;
}) {
  return (
    <section className="league-panel">
      <h3>{copy.battingStats}</h3>
      <StatTable
        label={copy.battingStats}
        name={copy.seasonColumn}
        columns={extra ? extraBattingColumns : battingColumns}
      >
        {rows.flatMap((row) =>
          row.batting
            ? [
                <tr key={`${row.seasonId}/${row.team.id}`}>
                  <SeasonCells row={row} />
                  <BattingCells line={row.batting} extra={extra} />
                </tr>,
              ]
            : [],
        )}
        {total ? (
          <tr>
            <SeasonCells />
            <BattingCells line={total} extra={extra} />
          </tr>
        ) : (
          <EmptyRow columns={(extra ? extraBattingColumns : battingColumns).length} />
        )}
      </StatTable>
    </section>
  );
}

function BattingCells({ line: b, extra }: { line: CareerBatting; extra: boolean }) {
  if (extra)
    return cells([
      b.games,
      b.plateAppearances,
      b.atBats,
      rate(onBasePlusSlugging(b, b.totalBases)),
      b.leftOnBase,
      rate(b.rispHits != null && b.rispAtBats ? b.rispHits / b.rispAtBats : null),
      b.groundedIntoDoublePlay,
      b.sacrificeBunts,
      b.sacrificeFlies,
      b.totalBases,
    ]);
  return cells([
    b.games,
    b.plateAppearances,
    b.atBats,
    b.runs,
    b.hits,
    b.doubles,
    b.triples,
    b.homeRuns,
    b.runsBattedIn,
    b.walks,
    b.intentionalWalks,
    b.strikeouts,
    b.hitByPitch,
    b.sacrificeBunts,
    b.sacrificeFlies,
    b.groundedIntoDoublePlay,
    b.stolenBases,
    b.caughtStealing,
    b.totalBases,
    rate(battingAverage(b)),
    rate(onBasePercentage(b)),
    rate(sluggingPercentage(b.totalBases, b.atBats)),
    rate(onBasePlusSlugging(b, b.totalBases)),
  ]);
}

function PitchingHistory({
  rows,
  total,
  extra,
}: {
  rows: readonly CareerSeasonStats[];
  total: CareerTotals;
  extra: boolean;
}) {
  return (
    <section className="league-panel">
      <h3>{copy.pitchingStats}</h3>
      <StatTable
        label={copy.pitchingStats}
        name={copy.seasonColumn}
        columns={extra ? extraPitchingColumns : pitchingColumns}
      >
        {rows.flatMap((row) =>
          row.pitching
            ? [
                <tr key={`${row.seasonId}/${row.team.id}`}>
                  <SeasonCells row={row} />
                  <PitchingCells line={row.pitching} record={row.pitchingRecord} extra={extra} />
                </tr>,
              ]
            : [],
        )}
        {total.pitching ? (
          <tr>
            <SeasonCells />
            <PitchingCells line={total.pitching} record={total.pitchingRecord} extra={extra} />
          </tr>
        ) : (
          <EmptyRow columns={(extra ? extraPitchingColumns : pitchingColumns).length} />
        )}
      </StatTable>
    </section>
  );
}

function PitchingCells({
  line: p,
  record,
  extra,
}: {
  extra: boolean;
  line: NonNullable<CareerTotals['pitching']>;
  record?: CareerTotals['pitchingRecord'];
}) {
  if (extra)
    return cells([
      p.appearances,
      formatInnings(p.outs),
      earnedRunAverage(p)?.toFixed(2),
      whip(p)?.toFixed(2),
      p.wildPitches,
      p.gamesFinished,
      p.completeGames,
      p.shutouts,
      p.noHitters,
      p.perfectGames,
      p.battersFaced ? (p.pitches / p.battersFaced).toFixed(2) : null,
      p.strikes != null && p.pitches ? `${((100 * p.strikes) / p.pitches).toFixed(1)}%` : null,
      p.outs ? ((27 * p.strikeouts) / p.outs).toFixed(2) : null,
      p.outs ? ((27 * p.walks) / p.outs).toFixed(2) : null,
    ]);
  return cells([
    p.appearances,
    p.starts,
    record?.wins,
    record?.losses,
    record?.saves,
    record?.holds,
    formatInnings(p.outs),
    p.hits,
    p.runs,
    p.earnedRuns,
    p.homeRunsAllowed,
    p.walks,
    p.strikeouts,
    p.hitBatters,
    p.battersFaced,
    p.pitches,
    p.strikes,
    p.groundOuts,
    p.airOuts,
    p.wildPitches,
    p.balks,
    p.pickoffs,
    whip(p)?.toFixed(2),
    earnedRunAverage(p)?.toFixed(2),
  ]);
}

function FieldingHistory({
  rows,
  total,
}: {
  rows: readonly CareerSeasonStats[];
  total: CareerTotals;
}) {
  return (
    <section className="league-panel">
      <h3>{copy.fieldingStats}</h3>
      <StatTable label={copy.fieldingStats} name={copy.seasonColumn} columns={fieldingColumns}>
        {rows.map((row) => (
          <FieldingRows key={`${row.seasonId}/${row.team.id}`} row={row} line={row} />
        ))}
        {rows.length ? (
          <FieldingRows line={total} />
        ) : (
          <EmptyRow columns={fieldingColumns.length} />
        )}
      </StatTable>
    </section>
  );
}

function EmptyRow({ columns }: { columns: number }) {
  return (
    <tr>
      <td colSpan={columns + 1}>{copy.noStats}</td>
    </tr>
  );
}

function FieldingRows({ row, line }: { row?: CareerSeasonStats; line: CareerTotals }) {
  const status = line.fieldingAvailability;
  if (line.fielding.length === 0) {
    return (
      <tr>
        <SeasonCells row={row} />
        <td colSpan={fieldingColumns.length - 1}>
          {status === 'recorded' ? copy.fieldingNoAppearances : copy.fieldingUnrecorded}
        </td>
      </tr>
    );
  }
  return line.fielding.map((entry, index) => (
    <tr key={entry.position}>
      <SeasonCells
        row={row}
        note={status === 'partial' && index === 0 ? copy.fieldingPartial : undefined}
      />
      <FieldingCells line={entry} />
    </tr>
  ));
}

function FieldingCells({ line: f }: { line: SeasonFielding }) {
  const chances = f.putouts + f.assists + f.errors;
  const percentage = chances ? (f.putouts + f.assists) / chances : null;
  return cells([
    f.position,
    f.games,
    f.starts,
    formatInnings(f.outs),
    f.putouts,
    f.assists,
    f.errors,
    f.doublePlays,
    f.passedBalls,
    chances,
    rate(percentage),
  ]);
}

function SeasonCells({ row, note }: { row?: CareerSeasonStats; note?: string }) {
  const leagueId = useLeagueId();
  return (
    <>
      <th scope="row" title={row?.season.abbreviation}>
        {row ? copy.namedSeason(row.season.number, row.season.name) : copy.careerTotals}
        {note && <small className="league-rate-note">{note}</small>}
      </th>
      <td>
        {row ? (
          <Link
            to={teamPath(row.team, leagueId, row.team.leagueId !== (leagueId ?? 'continental'))}
            title={row.team.name}
          >
            {row.team.abbreviation}
          </Link>
        ) : (
          '–'
        )}
      </td>
    </>
  );
}

function cells(values: readonly ReactNode[]) {
  return values.map((value, index) => <td key={index}>{value ?? '–'}</td>);
}
