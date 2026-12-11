import { describe, expect, it } from 'vitest';
import type { LeagueScheduledGame } from '#models/league/league';
import { groupGamesByDay, clockTime, initialMonth } from './calendar-days.ts';

const team = (id: string) => ({ id, name: id, location: id, abbreviation: id });
const game = (id: string, scheduledAt: number, final = false): LeagueScheduledGame =>
  ({
    id,
    slate: 1,
    phase: 'regular',
    scheduledAt,
    away: team('a'),
    home: team('h'),
    status: final ? { state: 'final' } : undefined,
  }) as unknown as LeagueScheduledGame;

describe('calendar days', () => {
  it('groups by the league time zone and orders games by time', () => {
    const late = Date.parse('2027-01-02T03:30:00Z');
    const early = Date.parse('2027-01-01T20:00:00Z');
    const days = groupGamesByDay([game('late', late), game('early', early)], 'America/New_York');
    expect([...days.keys()]).toEqual(['2027-01-01']);
    expect(days.get('2027-01-01')?.map(({ id }) => id)).toEqual(['early', 'late']);
    expect(clockTime(late, 'America/New_York')).toBe('22:30');
  });

  it('opens on the first unfinished game month', () => {
    const month = initialMonth(
      [
        game('a', Date.parse('2027-03-10T12:00:00Z'), true),
        game('b', Date.parse('2027-04-10T12:00:00Z')),
      ],
      'UTC',
    );
    expect(month.getMonth()).toBe(3);
  });
});
