import { MemoryRouter } from 'react-router';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { LeagueScope } from '#hooks/use-league-scope';
import type { LeagueTeamDetail } from '#models/league/league';
import type { RosterMoveMetadata, TemporaryEvent } from '#models/temporary-event';
import { LeagueRoster, RosterMovement } from './league-roster.tsx';
import { TooltipScope } from '#components/ui/menu-controls';

vi.mock('#components/portraits/appearance', () => ({ PlayerThumbnail: () => null }));
vi.mock('#components/management/session', () => ({ useEditorSession: () => ({ session: null }) }));

it('links the primary lineup and rotation to team-filtered hitting and pitching stats', () => {
  const detail: LeagueTeamDetail = {
    team: {
      id: 'north-1',
      name: 'North',
      location: 'North',
      abbreviation: 'NOR',
      leagueId: 'coastal',
      seasonNumber: 4,
    },
    divisionName: 'North',
    park: 'North Park',
    style: 'balanced',
    lineup: [],
    rotation: [],
    bench: [],
    bullpen: [],
    nextGames: [],
    recentResults: [],
  };
  const markup = renderToStaticMarkup(
    <MemoryRouter>
      <LeagueScope.Provider value="coastal">
        <LeagueRoster detail={detail} />
      </LeagueScope.Provider>
    </MemoryRouter>,
  );
  expect(markup).toContain(
    'href="/stats?league=coastal&amp;timeframe=season&amp;discipline=hitting&amp;season=4&amp;team=north-1"',
  );
  expect(markup).toContain(
    'href="/stats?league=coastal&amp;timeframe=season&amp;discipline=pitching&amp;season=4&amp;team=north-1"',
  );
  expect(markup.match(/>Full stats<\/a>/g)).toHaveLength(2);
  const farmPlayer = {
    id: 'farm-player',
    name: 'Farm Player',
    firstName: 'Farm',
    lastName: 'Player',
    position: 'SS' as const,
    bats: 'right' as const,
    throws: 'right' as const,
    battingProfile: { contact: 0, power: 0 },
  };
  const farm = renderToStaticMarkup(
    <MemoryRouter>
      <LeagueScope.Provider value="coastal">
        <LeagueRoster
          detail={{ ...detail, farmAssignments: [{ role: 'batter', player: farmPlayer }] }}
        />
      </LeagueScope.Provider>
    </MemoryRouter>,
  );
  expect(farm).toContain('Farm assignments');
  expect(farm).toContain('/player/farm-player');
  expect(markup).not.toContain('Farm assignments');
  const suspended = renderToStaticMarkup(
    <MemoryRouter>
      <LeagueScope.Provider value="coastal">
        <LeagueRoster
          detail={{ ...detail, suspendedList: [{ ...farmPlayer, gamesRemaining: 4 }] }}
        />
      </LeagueScope.Provider>
    </MemoryRouter>,
  );
  expect(suspended).toContain('Suspended players');
  expect(suspended).toContain('aria-label="Suspended"');
  expect(suspended).toContain('/player/farm-player');
  const continuous = renderToStaticMarkup(
    <MemoryRouter>
      <LeagueScope.Provider value="coastal">
        <LeagueRoster detail={{ ...detail, continuousBattingOrder: true }} />
      </LeagueScope.Provider>
    </MemoryRouter>,
  );
  expect(continuous).toContain('Primary fielders');
  expect(continuous).toContain('Extra hitters');
});

it('renders an accessible move arrow only in the destination roster section', () => {
  const events: TemporaryEvent[] = [
    {
      eventType: 'roster-move',
      metadata: {
        direction: 'up',
        fromSection: 'bench',
        toSection: 'lineup',
        move: 'lineupPromotion',
      },
      createdAt: 1,
      expiresAt: 2,
    },
  ];
  const markup = renderToStaticMarkup(
    <MemoryRouter>
      <TooltipScope>
        <RosterMovement events={events} section="lineup" />
      </TooltipScope>
    </MemoryRouter>,
  );
  expect(markup).toContain('aria-label="Promoted to lineup"');
  expect(markup).toContain('league-roster-move-up');
  expect(renderToStaticMarkup(<RosterMovement events={events} section="bench" />)).toBe('');
});

it('renders an accessible arrow for a player promoted in the manager working order', () => {
  const movement: RosterMoveMetadata = {
    direction: 'up',
    fromSection: 'rotation',
    toSection: 'rotation',
    move: 'rotationUp',
  };
  const markup = renderToStaticMarkup(
    <MemoryRouter>
      <TooltipScope>
        <RosterMovement events={undefined} movement={movement} section="rotation" />
      </TooltipScope>
    </MemoryRouter>,
  );
  expect(markup).toContain('aria-label="Moved up rotation"');
  expect(markup).toContain('league-roster-move-up');
});

it('renders an accessible down arrow for a player moved down in the manager working order', () => {
  const movement: RosterMoveMetadata = {
    direction: 'down',
    fromSection: 'rotation',
    toSection: 'rotation',
    move: 'rotationDown',
  };
  const markup = renderToStaticMarkup(
    <MemoryRouter>
      <TooltipScope>
        <RosterMovement events={undefined} movement={movement} section="rotation" />
      </TooltipScope>
    </MemoryRouter>,
  );
  expect(markup).toContain('aria-label="Moved down rotation"');
  expect(markup).toContain('league-roster-move-down');
});
