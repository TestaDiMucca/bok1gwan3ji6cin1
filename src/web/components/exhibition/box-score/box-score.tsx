import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router';
import { IdentityMark, JerseyColorContext } from '#components/portraits/appearance';
import { Link } from 'react-router';
import { useUrlTab } from '#hooks/use-url-tab';
import { SquareArrowRightExit } from 'lucide-react';
import { teamPath } from '#api/league-path';
import { TabBlock } from '#components/layout/tab-block';
import { scoreCopy as copy } from '#copy/en/exhibition';
import type { ExhibitionSnapshot } from '#models/exhibition';
import type { AdminGameModifiers } from '#models/game-modifiers';
import { TeamBoxTables } from './game-box-tables.tsx';
import { LineScore } from '#components/exhibition/line-score';
import '#styles/game/game-box-score.css';

interface BoxScoreProps {
  exhibition: Extract<ExhibitionSnapshot, { status: 'playing' | 'final' }>;
  league?: { leagueId?: string };
  worldPlayers?: boolean;
  adminModifiers?: AdminGameModifiers;
  hideTeamLink?: boolean;
}

const sides = ['away', 'home'] as const;

export function BoxScore({
  exhibition,
  league,
  worldPlayers,
  adminModifiers,
  hideTeamLink,
}: BoxScoreProps) {
  const { position } = exhibition;
  const live = exhibition.status === 'playing';
  const scores = live ? exhibition.boxScore : exhibition.result;
  const umpireChief = exhibition.umpireChief ?? exhibition.umpire?.chief;
  const umpireChiefId = exhibition.umpireChiefId ?? exhibition.umpire?.crewId ?? undefined;
  const [team] = useUrlTab<string>('team', undefined);
  const [, setSearchParams] = useSearchParams();
  const half = `${position.inning}/${position.batting}`;
  const previousHalf = useRef(half);
  useEffect(() => {
    if (previousHalf.current !== half && live) {
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.delete('team');
          return next;
        },
        { replace: true },
      );
    }
    previousHalf.current = half;
  }, [half, live, setSearchParams]);
  const requested = sides.find((side) => exhibition[side].id === team);
  const selected = requested ?? position.batting;

  return (
    <section className="scorecard" aria-labelledby="box-score-title">
      <h2 id="box-score-title">{copy.boxScore}</h2>
      <LineScore
        teams={exhibition}
        score={live ? exhibition.lineScore : exhibition.result}
        position={live ? position : undefined}
        renderTeam={
          league || exhibition.away.leagueId || exhibition.home.leagueId
            ? (side) => (
                <span className="schedule-club-mark">
                  <IdentityMark kind="club" identity={exhibition[side]} />
                  <abbr title={exhibition[side].name} aria-label={exhibition[side].name}>
                    {exhibition[side].abbreviation}
                  </abbr>
                </span>
              )
            : undefined
        }
      />
      <TabBlock
        label={copy.teamBoxScores}
        urlKey="team"
        selected={exhibition[selected].id}
        trailingControls={
          !hideTeamLink &&
          (league || exhibition[selected].leagueId) && (
            <Link
              className="ui-control box-score-team-link"
              to={teamPath(exhibition[selected], exhibition[selected].leagueId ?? league?.leagueId)}
            >
              <SquareArrowRightExit size={16} aria-hidden="true" />
              {copy.goToTeam}
            </Link>
          )
        }
        tabs={sides.map((id) => ({
          id: exhibition[id].id,
          label: exhibition[id].name,
          content: (
            <JerseyColorContext.Provider value={id === 'away' ? '#e4eeed' : undefined}>
              <TeamBoxTables
                side={id}
                decisions={live ? undefined : exhibition.pitchingDecisions}
                adminModifiers={adminModifiers}
                modifierInning={live ? position.inning : 1}
                civicBoostInning={live ? position.inning : undefined}
                team={exhibition[id]}
                umpireChief={umpireChief}
                umpireChiefId={umpireChiefId}
                managerContext={
                  league || exhibition[id].leagueId
                    ? { leagueId: exhibition[id].leagueId ?? league?.leagueId }
                    : undefined
                }
                score={scores[id]}
                notesContext={{
                  side: id,
                  opponent: exhibition[id === 'away' ? 'home' : 'away'],
                  result: live ? undefined : exhibition.result,
                }}
                season={exhibition.seasonBox}
                showReserves={live}
                appearance={live ? undefined : exhibition.playerAppearance}
                playerHref={
                  worldPlayers || league || exhibition[id].leagueId
                    ? (playerId) => `/player/${encodeURIComponent(playerId)}`
                    : undefined
                }
                activeBatter={live && position.batting === id ? position.batterId : undefined}
              />
            </JerseyColorContext.Provider>
          ),
        }))}
      />
    </section>
  );
}
