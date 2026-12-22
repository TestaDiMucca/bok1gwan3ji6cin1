import { ManagerBox, UmpireBox } from './manager-box.tsx';
import { PlayerPreview } from '#components/players/player-preview';
import { gamePlayerCard } from '#components/players/game-player-card';
import { PortraitAppearance } from '#components/portraits/appearance';
import type { PlayerAppearance } from '#models/artwork';
import type { BoxSeasonTotals, CareerBatting, CareerPitching } from '#models/league/league-stats';
import { scoreCopy as copy } from '#copy/en/exhibition';
import { gamePlayers } from '#helpers/game-players';
import {
  battingAverage,
  earnedRunAverage,
  formatInnings,
  onBasePlusSlugging,
} from '#helpers/statistics/stat-rates';
import type { ExhibitionTeam } from '#models/exhibition';
import type {
  BatterBoxDetails,
  BattingLine,
  PitcherBoxDetails,
  PitchingLine,
  PitchingDecisions,
  TeamBoxScore,
} from '#models/game-result';
import {
  BaserunningNotes,
  BattingNotes,
  FieldingNotes,
  PitchingNotes,
  StatValue,
} from './game-box-notes.tsx';
import type { BoxNoteContext } from './fielding-notes.ts';
import { ReserveTables } from './reserve-tables.tsx';
import { displayBattingRole } from '../lineup-positions.ts';
import {
  AdminModifierBadges,
  CivicBoostBadge,
  PlayerGameModifierBadge,
} from '#components/exhibition/modifier-badges';
import type { AdminGameModifiers } from '#models/game-modifiers';

const battingColumns = ['atBats', 'runs', 'hits', 'runsBattedIn', 'walks', 'strikeouts'] as const;
const pitchingColumns = [
  'inningsPitched',
  'hits',
  'runs',
  'earnedRuns',
  'walks',
  'strikeouts',
  'homeRuns',
  'era',
] as const;

interface BoxTeamProps {
  team: ExhibitionTeam;
  score: TeamBoxScore;
  activeBatter?: string;
  appearance?: Readonly<Record<string, PlayerAppearance>>;
  season?: BoxSeasonTotals;
  playerHref?: (playerId: string) => string;
  showReserves?: boolean;
  managerContext?: { leagueId?: string };
  umpireChief?: string;
  umpireChiefId?: string;
  notesContext?: BoxNoteContext;
  adminModifiers?: AdminGameModifiers;
  side: 'away' | 'home';
  modifierInning?: number;
  civicBoostInning?: number;
  decisions?: PitchingDecisions;
}

export function TeamBoxTables(props: BoxTeamProps) {
  return (
    <div className="game-box-tables">
      <BattingTable {...props} />
      <PitchingTable {...props} />
      {props.showReserves && props.team.available && (
        <ReserveTables
          team={props.team}
          score={props.score}
          season={props.season}
          playerHref={props.playerHref}
        />
      )}
      <ManagerBox team={props.team} context={props.managerContext} />
      {props.umpireChief && <UmpireBox chief={props.umpireChief} id={props.umpireChiefId} />}
    </div>
  );
}

function BattingTable({
  team,
  score,
  activeBatter,
  playerHref,
  season,
  appearance,
  notesContext,
  adminModifiers,
  side,
  modifierInning,
  civicBoostInning,
}: BoxTeamProps) {
  const players = new Map(gamePlayers(team).map((player) => [player.id, player]));
  const lineByPlayer = new Map(score.batting.map((line) => [line.playerId, line]));
  const battingRows =
    score.battingOrder?.map(({ playerId, slot, roles }, index, order) => ({
      line: lineByPlayer.get(playerId)!,
      position: roles
        .map((role) => displayBattingRole(role, Boolean(team.assignments?.continuousOrder)))
        .join('–'),
      reserve: order[index - 1]?.slot === slot,
    })) ??
    score.batting.map((line) => ({
      line,
      position: team.lineup.find(({ id }) => id === line.playerId)?.position,
      reserve: false,
    }));
  const totals = { atBats: 0, runs: 0, hits: 0, runsBattedIn: 0, walks: 0, strikeouts: 0 };
  const details = score.details?.batting;
  for (const line of score.batting) {
    for (const key of battingColumns) totals[key] += line[key];
  }

  return (
    <div className="team-stats">
      <div className="table-scroll">
        <table className="game-box-table">
          <caption>{copy.batting(team.abbreviation)}</caption>
          <thead>
            <tr>
              <th scope="col">{copy.batter}</th>
              {battingColumns.map((key) => (
                <th key={key} scope="col">
                  {copy.columns[key]}
                </th>
              ))}
              <th scope="col">
                <abbr title={copy.averageHelp}>{copy.average}</abbr>
              </th>
              <th scope="col">
                <abbr title={copy.opsHelp}>{copy.ops}</abbr>
              </th>
            </tr>
          </thead>
          <tbody>
            {battingRows.map(({ line, position, reserve }) => {
              const player = players.get(line.playerId);
              const atBat = line.playerId === activeBatter;
              return (
                <tr key={line.playerId} className={atBat ? 'box-score-at-bat' : undefined}>
                  <th
                    scope="row"
                    aria-current={atBat ? 'true' : undefined}
                    className={reserve ? 'box-score-reserve' : undefined}
                  >
                    <BoxPlayer
                      id={line.playerId}
                      name={player?.name}
                      href={playerHref}
                      portrait={appearance?.[line.playerId]}
                      team={team}
                      modifiers={
                        adminModifiers ? (adminModifiers.players[line.playerId] ?? []) : undefined
                      }
                      gameModifier={adminModifiers?.game}
                      teamModifiers={adminModifiers?.teams[side]}
                      inning={modifierInning}
                    />
                    <CivicBoostBadge boost={player?.civicBoost} inning={civicBoostInning} />{' '}
                    <span className="box-score-position">{position}</span>
                    <AdminModifierBadges
                      modifiers={
                        adminModifiers ? (adminModifiers.players[line.playerId] ?? []) : undefined
                      }
                      level="P"
                      inning={modifierInning}
                    />
                    <PlayerGameModifierBadge game={adminModifiers?.game} playerId={line.playerId} />
                    <AdminModifierBadges
                      modifiers={adminModifiers?.teams[side]}
                      level="T"
                      inning={modifierInning}
                    />
                  </th>
                  <BattingCells
                    line={line}
                    details={details?.[line.playerId]}
                    season={season && (season[line.playerId]?.batting ?? null)}
                  />
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">{copy.totals}</th>
              <BattingCountCells line={totals} />
              <td />
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
      <BattingNotes team={team} score={score} />
      <BaserunningNotes team={team} score={score} context={notesContext} />
      <FieldingNotes team={team} score={score} context={notesContext} />
    </div>
  );
}

function PitchingTable({
  team,
  score,
  playerHref,
  season,
  appearance,
  adminModifiers,
  side,
  modifierInning,
  civicBoostInning,
  decisions,
}: BoxTeamProps) {
  const { pitching } = score;
  const players = new Map(gamePlayers(team).map((player) => [player.id, player]));
  const appearances = score.pitchingAppearances ?? [
    { ...pitching, playerId: team.startingPitcher.id, details: score.details?.pitching },
  ];
  return (
    <div className="team-stats">
      <div className="table-scroll">
        <table className="game-box-table">
          <caption>{copy.pitching(team.abbreviation)}</caption>
          <thead>
            <tr>
              <th scope="col">{copy.pitcher}</th>
              {pitchingColumns.map((key) => (
                <th key={key} scope="col">
                  {copy.columns[key]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {appearances.map((line) => {
              const totals = season && (season[line.playerId]?.pitching ?? null);
              const player = players.get(line.playerId);
              return (
                <tr key={line.playerId}>
                  <th scope="row">
                    <BoxPlayer
                      id={line.playerId}
                      name={player?.name}
                      href={playerHref}
                      portrait={appearance?.[line.playerId]}
                      team={team}
                      modifiers={adminModifiers?.players[line.playerId]}
                      gameModifier={adminModifiers?.game}
                      teamModifiers={adminModifiers?.teams[side]}
                      inning={modifierInning}
                    />
                    <CivicBoostBadge boost={player?.civicBoost} inning={civicBoostInning} />
                    <span className="box-score-position">P</span>
                    <PitcherDecision
                      id={line.playerId}
                      decisions={decisions}
                      record={season?.[line.playerId]?.pitchingRecord}
                      partial={season?.[line.playerId]?.pitchingRecordPartial}
                    />
                    <AdminModifierBadges
                      modifiers={adminModifiers?.players[line.playerId]}
                      level="P"
                      inning={modifierInning}
                    />
                    <PlayerGameModifierBadge game={adminModifiers?.game} playerId={line.playerId} />
                    <AdminModifierBadges
                      modifiers={adminModifiers?.teams[side]}
                      level="T"
                      inning={modifierInning}
                    />
                  </th>
                  <PitchingCells line={line} details={line.details} season={totals} />
                </tr>
              );
            })}
          </tbody>
          {score.pitchingAppearances && (
            <tfoot>
              <tr>
                <th scope="row">{copy.totals}</th>
                <PitchingCells line={pitching} details={score.details?.pitching} total />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <PitchingNotes score={score} team={team} />
    </div>
  );
}

function PitcherDecision({
  id,
  decisions,
  record,
  partial,
}: {
  id: string;
  decisions?: PitchingDecisions;
  record?: NonNullable<BoxSeasonTotals[string]['pitchingRecord']>;
  partial?: boolean;
}) {
  if (!decisions) return null;
  const labels: string[] = [];
  if (decisions.winningPitcherId === id)
    labels.push(`W, ${record && !partial ? `${record.wins}–${record.losses}` : '–'}`);
  if (decisions.losingPitcherId === id)
    labels.push(`L, ${record && !partial ? `${record.wins}–${record.losses}` : '–'}`);
  if (decisions.savePitcherId === id) labels.push(`SV, ${record?.saves ?? '–'}`);
  if (decisions.holdPitcherIds.includes(id)) labels.push(`HLD, ${record?.holds ?? '–'}`);
  return labels.length ? <span className="box-score-decision"> ({labels.join(' · ')})</span> : null;
}

function BoxPlayer({
  id,
  name = id,
  href,
  portrait,
  team,
  modifiers,
  gameModifier,
  teamModifiers,
  inning,
}: {
  id: string;
  name?: string;
  href?: BoxTeamProps['playerHref'];
  portrait?: PlayerAppearance;
  team: ExhibitionTeam;
  modifiers?: readonly import('#models/differentiation').TemporaryModifier[];
  gameModifier?: AdminGameModifiers['game'];
  teamModifiers?: AdminGameModifiers['teams']['away'];
  inning?: number;
}) {
  const profile = gamePlayers(team).find((candidate) => candidate.id === id) ?? { id, name };
  const player = (
    <PlayerPreview
      player={gamePlayerCard(profile, team, portrait)}
      showNickname={false}
      href={href?.(id)}
      modifiers={modifiers}
      gameModifier={gameModifier}
      teamModifiers={teamModifiers}
      inning={inning}
    />
  );
  return portrait ? (
    <span className="box-player-mark">
      <PortraitAppearance player={portrait} identity={team} />
      {player}
    </span>
  ) : (
    player
  );
}

function PitchingCells({
  line,
  details,
  season,
  total,
}: {
  line: PitchingLine;
  details?: Partial<PitcherBoxDetails>;
  season?: CareerPitching | null;
  total?: boolean;
}) {
  const earnedRuns = details?.earnedRuns ?? line.runs;
  const era = season === null ? null : earnedRunAverage(season ?? { ...line, earnedRuns });
  return (
    <>
      <td>{formatInnings(line.outs)}</td>
      <td>{line.hits}</td>
      <td>{line.runs}</td>
      <td>{earnedRuns}</td>
      <td>{line.walks}</td>
      <td>{line.strikeouts}</td>
      <td>
        <StatValue value={details?.homeRunsAllowed} />
      </td>
      <td>{!total && <StatValue value={era?.toFixed(2)} />}</td>
    </>
  );
}

function BattingCountCells({ line }: { line: Omit<BattingLine, 'playerId'> }) {
  return (
    <>
      {battingColumns.map((key) => (
        <td key={key}>{line[key]}</td>
      ))}
    </>
  );
}

function BattingCells({
  line,
  details,
  season,
}: {
  line: BattingLine;
  details?: BatterBoxDetails;
  season?: CareerBatting | null;
}) {
  const rates = season === null ? null : battingRates(season ?? line, season ?? details);
  return (
    <>
      <BattingCountCells line={line} />
      <td>
        <StatValue value={rates?.average} />
      </td>
      <td>
        <StatValue value={rates?.ops} />
      </td>
    </>
  );
}

function battingRates(
  line: Omit<BattingLine, 'playerId'>,
  details?: Partial<Pick<CareerBatting, 'hitByPitch' | 'sacrificeFlies' | 'totalBases'>>,
) {
  const rateLine = {
    ...line,
    hitByPitch: details?.hitByPitch,
    sacrificeFlies: details?.sacrificeFlies,
  };
  const ops = onBasePlusSlugging(rateLine, details?.totalBases ?? (line.hits === 0 ? 0 : null));
  const rate = (value: number | null) => value?.toFixed(3).replace(/^0\./, '.');
  return { average: rate(battingAverage(line)), ops: rate(ops) };
}
