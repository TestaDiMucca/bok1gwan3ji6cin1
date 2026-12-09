import { IdentityMark } from '#components/portraits/appearance';
import { useState } from 'react';
import { leaguePath, seasonSuffix } from '#api/league-path';
import { TabBlock } from '#components/layout/tab-block';
import { scoreCopy as copy } from '#copy/en/exhibition';
import type { ExhibitionSnapshot } from '#models/exhibition';
import type { BattingSide } from '#models/game-result';
import { TeamBoxTables } from './game-box-tables.tsx';
import { LineScore } from '#components/exhibition/line-score';
import '#styles/game/game-box-score.css';

interface BoxScoreProps {
  exhibition: Extract<ExhibitionSnapshot, { status: 'playing' | 'final' }>;
  league?: { leagueId?: string };
  worldPlayers?: boolean;
}

const sides = ['away', 'home'] as const;

export function BoxScore({ exhibition, league, worldPlayers }: BoxScoreProps) {
  const { position } = exhibition;
  const live = exhibition.status === 'playing';
  const scores = live ? exhibition.boxScore : exhibition.result;
  const half = `${position.inning}-${position.batting}`;
  const [manual, setManual] = useState<{ half: string; side: BattingSide } | null>(null);
  const selected = manual?.half === half ? manual.side : position.batting;

  return (
    <section className="scorecard" aria-labelledby="box-score-title">
      <h2 id="box-score-title">{copy.boxScore}</h2>
      <LineScore
        teams={exhibition}
        score={live ? exhibition.lineScore : exhibition.result}
        position={live ? position : undefined}
        renderTeam={
          league &&
          ((side) => (
            <span className="schedule-club-mark">
              <IdentityMark kind="club" identity={exhibition[side]} />
              <abbr title={exhibition[side].name} aria-label={exhibition[side].name}>
                {exhibition[side].abbreviation}
              </abbr>
            </span>
          ))
        }
      />
      <TabBlock
        label={copy.teamBoxScores}
        selected={selected}
        onSelect={(side) => setManual({ half, side })}
        tabs={sides.map((id) => ({
          id,
          label: exhibition[id].name,
          content: (
            <TeamBoxTables
              team={exhibition[id]}
              managerContext={league && { leagueId: exhibition[id].leagueId ?? league.leagueId }}
              score={scores[id]}
              season={exhibition.seasonBox}
              showReserves={live}
              appearance={live ? undefined : exhibition.playerAppearance}
              playerHref={
                worldPlayers
                  ? (playerId) => `/players/${encodeURIComponent(playerId)}`
                  : league &&
                    ((playerId) =>
                      leaguePath(
                        exhibition[id].leagueId ?? league.leagueId,
                        `/players/${encodeURIComponent(playerId)}${seasonSuffix(exhibition[id].seasonNumber)}`,
                      ))
              }
              activeBatter={live && position.batting === id ? position.batterId : undefined}
            />
          ),
        }))}
      />
    </section>
  );
}
