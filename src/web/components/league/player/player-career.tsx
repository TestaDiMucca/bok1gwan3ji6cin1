import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useUrlTab } from '#hooks/use-url-tab';
import { teamPath } from '#api/league-path';
import { TabBlock } from '#components/layout/tab-block';
import { SegmentedFilter, SwitchField } from '#components/ui/controls';
import { LoadingStatus } from '#components/ui/loading-status';
import { ReadError } from '#components/league/read-error';
import { leagueCopy as copy } from '#copy/en/league';
import { classificationCopy } from '#copy/en/classification';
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
import { usePlayerGameLog } from '#hooks/use-league';
import type { GamePhase } from '#models/league/league';
import type {
  CareerBatting,
  CareerSeasonStats,
  CareerTotals,
  PlayerGameLog,
  PlayerHittingGameLog,
  PlayerPitchingGameLog,
  PlayerCareerStats,
  SeasonFielding,
} from '#models/league/league-stats';
import { rate, StatTable } from './league-stats.tsx';

type Category = 'batting' | 'fielding' | 'pitching';
type CareerScope = GamePhase | 'farm';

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
  'pinchHits',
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
const gameLogBaseBattingColumns = [
  'team',
  'games',
  'atBats',
  'runs',
  'hits',
  'homeRuns',
  'runsBattedIn',
  'walks',
  'strikeouts',
  'average',
] as const satisfies readonly (typeof battingColumns)[number][];
const gameLogBasePitchingColumns = [
  'team',
  'games',
  'starts',
  'inningsPitched',
  'hits',
  'runs',
  'walks',
  'strikeouts',
  'pitches',
  'whip',
] as const satisfies readonly (typeof pitchingColumns)[number][];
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
  'totalChances',
  'fieldingPercentage',
] as const;
const extraFieldingColumns = [
  'team',
  'position',
  'games',
  'defensiveInnings',
  'outsAboveAverage',
  'rangeFactor',
  'rangeFactorNine',
  'passedBalls',
  'stolenBasesAllowed',
  'catcherCaughtStealing',
  'catcherCaughtStealingPct',
] as const;

export function PlayerCareer({ player }: { player: PlayerCareerStats }) {
  const [query] = useSearchParams();
  const [extra, setExtra] = useState(false);
  const [phase, selectPhase] = useState<GamePhase>('regular');
  const [scope, selectScope] = useState<CareerScope>('regular');
  const farm = scope === 'farm';
  const rows = farm
    ? (player.farm?.seasons ?? [])
    : player.seasons.filter((row) => row.phase === scope);
  const total = farm ? player.farm!.totals : player.totals[scope];
  const available = {
    batting: Boolean(total.batting),
    fielding: total.fielding.length > 0,
    pitching: Boolean(total.pitching),
  };
  const postseasonTotals = player.totals.postseason;
  const hasPostseasonStats =
    Boolean(postseasonTotals.batting || postseasonTotals.pitching) ||
    postseasonTotals.fielding.length > 0;
  const categories = (['batting', 'fielding', 'pitching'] as const).map((id) => ({
    id,
    disabled: !available[id],
  }));
  const defaultCategory = player.position === 'P' ? 'pitching' : 'batting';
  const fallback = available[defaultCategory]
    ? defaultCategory
    : categories.find((entry) => !entry.disabled)?.id;
  const [selected] = useUrlTab<Category>('category', fallback, categories);
  const tabs = [
    {
      id: 'batting',
      label: copy.battingStats,
      disabled: !available.batting,
      content: <BattingHistory rows={rows} total={total.batting} extra={extra} farm={farm} />,
    },
    {
      id: 'fielding',
      label: copy.fieldingStats,
      disabled: !available.fielding,
      content: <FieldingHistory rows={rows} total={total} farm={farm} extra={extra} />,
    },
    {
      id: 'pitching',
      label: copy.pitchingStats,
      disabled: !available.pitching,
      content: <PitchingHistory rows={rows} total={total} extra={extra} farm={farm} />,
    },
  ] as const;
  const selectedTab = tabs.find((tab) => tab.id === selected);
  return (
    <div className="player-career">
      <div className="league-panel-heading">
        <h3>{copy.careerStats}</h3>
        {selected && (
          <div className="player-career-controls">
            <SwitchField checked={extra} label={copy.extraStats} onChange={setExtra} />
          </div>
        )}
      </div>
      <section className="league-panel player-career-panel" aria-label={copy.careerStats}>
        <div className="league-panel-heading player-career-panel-heading">
          <h3>{selectedTab?.label ?? copy.careerStats}</h3>
          <div className="player-career-panel-controls">
            <SegmentedFilter
              label={copy.seasonScope}
              value={scope}
              change={(value) => {
                selectScope(value);
                if (value !== 'farm') selectPhase(value);
              }}
              options={[
                { value: 'regular', label: copy.regularSeason },
                {
                  value: 'postseason',
                  label: copy.careerPostseason,
                  disabled: !hasPostseasonStats,
                },
                ...(player.farm?.seasons.length
                  ? [{ value: 'farm' as const, label: copy.careerFarm }]
                  : []),
              ]}
            />
            <TabBlock
              bare
              urlKey="category"
              label={copy.careerStats}
              selected={selected}
              tabs={tabs}
            />
          </div>
        </div>
        {selectedTab?.content ?? <p>{copy.noStats}</p>}
      </section>
      <PlayerGameLog
        leagueId={player.team.leagueId}
        playerId={player.id}
        phase={phase}
        season={query.get('season') ?? undefined}
        initialDiscipline={player.position === 'P' ? 'pitching' : 'hitting'}
      />
    </div>
  );
}

type GameLogDiscipline = 'hitting' | 'pitching';
type GameLogAvailability = Readonly<Record<GameLogDiscipline, boolean>>;

function availableGameLogDiscipline(
  discipline: GameLogDiscipline,
  availability: GameLogAvailability | undefined,
): GameLogDiscipline {
  if (!availability || availability[discipline]) return discipline;
  if (availability.hitting) return 'hitting';
  if (availability.pitching) return 'pitching';
  return discipline;
}

function gameLogDayLabel(
  mode: PlayerGameLog['mode'] | undefined,
  day: number,
  scheduledAt?: number,
  homeTimeZone?: string,
): string {
  if (mode === 'real-time' && scheduledAt !== undefined)
    return new Date(scheduledAt).toLocaleDateString('en-US', {
      timeZone: homeTimeZone ?? 'UTC',
      month: '2-digit',
      day: '2-digit',
    });
  return `G${day}`;
}

function PlayerGameLog({
  leagueId,
  playerId,
  phase,
  season,
  initialDiscipline,
}: {
  leagueId?: string;
  playerId: string;
  phase: GamePhase;
  season?: string;
  initialDiscipline: GameLogDiscipline;
}) {
  const [discipline, selectDiscipline] = useState(initialDiscipline);
  const { result, retry } = usePlayerGameLog(leagueId, playerId, phase, season);
  const log = result.status === 'ready' ? result.value : undefined;
  const availability = log
    ? { hitting: log.hitting.length > 0, pitching: log.pitching.length > 0 }
    : undefined;
  const selectedDiscipline = availableGameLogDiscipline(discipline, availability);
  const entries = log?.[selectedDiscipline] ?? [];
  return (
    <section className="league-panel player-game-log" aria-label={copy.gameLog}>
      <div className="league-panel-heading">
        <h3>{copy.gameLog}</h3>
        <SegmentedFilter
          label={copy.gameLogDiscipline}
          value={selectedDiscipline}
          change={selectDiscipline}
          options={[
            {
              value: 'hitting',
              label: copy.hittingStats,
              disabled: availability !== undefined && !availability.hitting,
            },
            {
              value: 'pitching',
              label: copy.pitchingStats,
              disabled: availability !== undefined && !availability.pitching,
            },
          ]}
        />
      </div>
      {result.status === 'loading' && <LoadingStatus>{copy.loadingGameLog}</LoadingStatus>}
      {result.status === 'error' && <ReadError message={copy.gameLogError} retry={retry} />}
      {result.status === 'ready' &&
        (entries.length ? (
          <div className="player-game-log-scroll">
            {selectedDiscipline === 'hitting' ? (
              <HittingGameLog entries={log?.hitting ?? []} mode={log?.mode} />
            ) : (
              <PitchingGameLog entries={log?.pitching ?? []} mode={log?.mode} />
            )}
          </div>
        ) : (
          <p>{copy.noGameLogs}</p>
        ))}
    </section>
  );
}

function HittingGameLog({
  entries,
  mode,
}: {
  entries: readonly PlayerHittingGameLog[];
  mode: PlayerGameLog['mode'] | undefined;
}) {
  const columns = gameBattingColumns(entries);
  return (
    <StatTable label={`${copy.hittingStats} ${copy.gameLog}`} name={copy.gameDay} columns={columns}>
      {entries.map((entry) => (
        <tr key={entry.gameId}>
          <th scope="row">
            {gameLogDayLabel(mode, entry.day, entry.scheduledAt, entry.homeTimeZone)}
          </th>
          {gameBattingCells(entry, columns)}
        </tr>
      ))}
    </StatTable>
  );
}

function PitchingGameLog({
  entries,
  mode,
}: {
  entries: readonly PlayerPitchingGameLog[];
  mode: PlayerGameLog['mode'] | undefined;
}) {
  const columns = gamePitchingColumns(entries);
  return (
    <StatTable
      label={`${copy.pitchingStats} ${copy.gameLog}`}
      name={copy.gameDay}
      columns={columns}
    >
      {entries.map((entry) => (
        <tr key={entry.gameId}>
          <th scope="row">
            {gameLogDayLabel(mode, entry.day, entry.scheduledAt, entry.homeTimeZone)}
          </th>
          {gamePitchingCells(entry, columns)}
        </tr>
      ))}
    </StatTable>
  );
}

function gameBattingColumns(entries: readonly PlayerHittingGameLog[]) {
  const optionalFields = {
    plateAppearances: 'plateAppearances',
    doubles: 'doubles',
    triples: 'triples',
    intentionalWalks: 'intentionalWalks',
    hitByPitch: 'hitByPitch',
    sacrificeBunts: 'sacrificeBunts',
    sacrificeFlies: 'sacrificeFlies',
    groundedIntoDoublePlay: 'groundedIntoDoublePlay',
    stolenBases: 'stolenBases',
    caughtStealing: 'caughtStealing',
    totalBases: 'totalBases',
  } as const;
  if (!entries.length) return [...gameLogBaseBattingColumns];
  return battingColumns.filter((column) => {
    if (gameLogBaseBattingColumns.some((required) => required === column)) return true;
    if (column === 'onBase')
      return entries.every(({ line }) => line.hitByPitch !== null && line.sacrificeFlies !== null);
    if (column === 'slugging') return entries.every(({ line }) => line.totalBases !== null);
    if (column === 'ops')
      return entries.every(
        ({ line }) =>
          line.totalBases !== null && line.hitByPitch !== null && line.sacrificeFlies !== null,
      );
    const field = optionalFields[column as keyof typeof optionalFields];
    return field ? entries.every(({ line }) => line[field] != null) : false;
  });
}

function gameBattingCells(
  entry: PlayerHittingGameLog,
  columns: readonly (typeof battingColumns)[number][],
) {
  const line = entry.line;
  const toDate = entry.seasonToDate;
  const values: Record<string, ReactNode> = {
    team: entry.team.abbreviation,
    games: line.games,
    plateAppearances: line.plateAppearances,
    atBats: line.atBats,
    runs: line.runs,
    hits: line.hits,
    doubles: line.doubles,
    triples: line.triples,
    homeRuns: line.homeRuns,
    runsBattedIn: line.runsBattedIn,
    walks: line.walks,
    intentionalWalks: line.intentionalWalks,
    strikeouts: line.strikeouts,
    hitByPitch: line.hitByPitch,
    sacrificeBunts: line.sacrificeBunts,
    sacrificeFlies: line.sacrificeFlies,
    groundedIntoDoublePlay: line.groundedIntoDoublePlay,
    pinchHits: line.pinchHits,
    stolenBases: line.stolenBases,
    caughtStealing: line.caughtStealing,
    totalBases: line.totalBases,
    average: rate(battingAverage(toDate)),
    onBase: rate(onBasePercentage(toDate)),
    slugging: rate(sluggingPercentage(toDate.totalBases, toDate.atBats)),
    ops: rate(onBasePlusSlugging(toDate, toDate.totalBases)),
  };
  return columns.map((column) => <td key={column}>{values[column] ?? '–'}</td>);
}

function gamePitchingColumns(entries: readonly PlayerPitchingGameLog[]) {
  const optionalFields = {
    earnedRuns: 'earnedRuns',
    homeRunsAllowed: 'homeRunsAllowed',
    hitBatters: 'hitBatters',
    battersFaced: 'battersFaced',
    pitches: 'pitches',
    strikes: 'strikes',
    groundOuts: 'groundOuts',
    airOuts: 'airOuts',
    wildPitches: 'wildPitches',
    balks: 'balks',
    pickoffs: 'pickoffs',
  } as const;
  if (!entries.length) return [...gameLogBasePitchingColumns];
  return pitchingColumns.filter((column) => {
    if (gameLogBasePitchingColumns.some((required) => required === column)) return true;
    if (column === 'wins' || column === 'losses' || column === 'saves' || column === 'holds')
      return entries.every(
        ({ pitchingRecord, pitchingRecordPartial }) =>
          pitchingRecord !== undefined && !pitchingRecordPartial,
      );
    if (column === 'era') return entries.every(({ line }) => line.earnedRuns !== null);
    const field = optionalFields[column as keyof typeof optionalFields];
    return field ? entries.every(({ line }) => line[field] != null) : false;
  });
}

function gamePitchingCells(
  entry: PlayerPitchingGameLog,
  columns: readonly (typeof pitchingColumns)[number][],
) {
  const line = entry.line;
  const toDate = entry.seasonToDate;
  const record = entry.pitchingRecordPartial ? undefined : entry.pitchingRecord;
  const values: Record<string, ReactNode> = {
    team: entry.team.abbreviation,
    games: line.appearances,
    starts: line.starts,
    wins: record?.wins,
    losses: record?.losses,
    saves: record?.saves,
    holds: record?.holds,
    inningsPitched: formatInnings(line.outs),
    hits: line.hits,
    runs: line.runs,
    earnedRuns: line.earnedRuns,
    homeRunsAllowed: line.homeRunsAllowed,
    walks: line.walks,
    strikeouts: line.strikeouts,
    hitBatters: line.hitBatters,
    battersFaced: line.battersFaced,
    pitches: line.pitches,
    strikes: line.strikes,
    groundOuts: line.groundOuts,
    airOuts: line.airOuts,
    wildPitches: line.wildPitches,
    balks: line.balks,
    pickoffs: line.pickoffs,
    whip: whip(toDate)?.toFixed(2),
    era: earnedRunAverage(toDate)?.toFixed(2),
  };
  return columns.map((column) => <td key={column}>{values[column] ?? '–'}</td>);
}

function BattingHistory({
  rows,
  total,
  extra,
  farm,
}: {
  rows: readonly CareerSeasonStats[];
  total: CareerTotals['batting'];
  extra: boolean;
  farm: boolean;
}) {
  return (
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
          <SeasonCells farm={farm} />
          <BattingCells line={total} extra={extra} />
        </tr>
      ) : (
        <EmptyRow columns={(extra ? extraBattingColumns : battingColumns).length} />
      )}
    </StatTable>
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
      b.pinchHits,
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
  farm,
}: {
  rows: readonly CareerSeasonStats[];
  total: CareerTotals;
  extra: boolean;
  farm: boolean;
}) {
  return (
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
          <SeasonCells farm={farm} />
          <PitchingCells line={total.pitching} record={total.pitchingRecord} extra={extra} />
        </tr>
      ) : (
        <EmptyRow columns={(extra ? extraPitchingColumns : pitchingColumns).length} />
      )}
    </StatTable>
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
  farm,
  extra,
}: {
  rows: readonly CareerSeasonStats[];
  total: CareerTotals;
  farm: boolean;
  extra: boolean;
}) {
  return (
    <StatTable
      label={copy.fieldingStats}
      name={copy.seasonColumn}
      columns={extra ? extraFieldingColumns : fieldingColumns}
    >
      {rows.map((row) => (
        <FieldingRows key={`${row.seasonId}/${row.team.id}`} row={row} line={row} extra={extra} />
      ))}
      {rows.length ? (
        <FieldingRows line={total} farm={farm} extra={extra} />
      ) : (
        <EmptyRow columns={(extra ? extraFieldingColumns : fieldingColumns).length} />
      )}
    </StatTable>
  );
}

function EmptyRow({ columns }: { columns: number }) {
  return (
    <tr>
      <td colSpan={columns + 1}>{copy.noStats}</td>
    </tr>
  );
}

function FieldingRows({
  row,
  line,
  farm,
  extra,
}: {
  row?: CareerSeasonStats;
  line: CareerTotals;
  farm?: boolean;
  extra: boolean;
}) {
  const status = line.fieldingAvailability;
  if (line.fielding.length === 0) {
    return (
      <tr>
        <SeasonCells row={row} farm={farm} />
        <td colSpan={(extra ? extraFieldingColumns : fieldingColumns).length - 1}>
          {status === 'recorded' ? copy.fieldingNoAppearances : copy.fieldingUnrecorded}
        </td>
      </tr>
    );
  }
  return line.fielding.map((entry, index) => (
    <tr key={entry.position}>
      <SeasonCells
        row={row}
        farm={farm}
        note={status === 'partial' && index === 0 ? copy.fieldingPartial : undefined}
      />
      <FieldingCells line={entry} extra={extra} />
    </tr>
  ));
}

function FieldingCells({ line: f, extra }: { line: SeasonFielding; extra: boolean }) {
  if (extra) {
    const chances = (f.catcherCaughtStealing ?? 0) + (f.stolenBasesAllowed ?? 0);
    return cells([
      f.position,
      f.games,
      f.position === 'DH' ? '-' : formatInnings(f.outs),
      f.fieldingOpportunities && f.outsAboveAverage != null ? f.outsAboveAverage.toFixed(2) : '-',
      f.position !== 'DH' && f.games ? ((f.putouts + f.assists) / f.games).toFixed(2) : '-',
      f.outs ? ((27 * (f.putouts + f.assists)) / f.outs).toFixed(2) : '-',
      f.passedBalls,
      f.stolenBasesAllowed,
      f.catcherCaughtStealing,
      chances && f.catcherCaughtStealing != null
        ? `${((100 * f.catcherCaughtStealing) / chances).toFixed(1)}%`
        : '-',
    ]);
  }
  if (f.position === 'DH')
    return cells([f.position, f.games, f.starts, '-', '-', '-', '-', '-', '-', '-', '-']);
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
    chances,
    rate(percentage),
  ]);
}

function SeasonCells({
  row,
  note,
  farm,
}: {
  row?: CareerSeasonStats;
  note?: string;
  farm?: boolean;
}) {
  const leagueId = useLeagueId();
  return (
    <>
      <th scope="row" title={row?.season.abbreviation}>
        {row?.farmTier
          ? copy.farmSeason(row.season.number, classificationCopy.classes[row.farmTier])
          : row
            ? copy.namedSeason(row.season.number, row.season.name)
            : farm
              ? copy.farmTotals
              : copy.careerTotals}
        {note && <small className="league-rate-note">{note}</small>}
      </th>
      <td>
        {row?.farmTier ? (
          <span title={row.team.name}>{row.team.abbreviation}</span>
        ) : row ? (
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
