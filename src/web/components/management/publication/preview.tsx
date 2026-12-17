import type { PublicationPreview } from '#models/season-publication';
import { managementCopy as copy } from '#copy/en/management';

export function CalendarPreview({ value }: { value: PublicationPreview }) {
  return (
    <>
      <p>
        {copy.calendarTotal(value.games, value.slates)}
        {value.partner && ` · ${value.partner}`}
      </p>
      {value.byeCalendar && (
        <p>{copy.byeCalendar(value.byeCalendar.gamesPerClub, value.byeCalendar.extraSlates)}</p>
      )}
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {[copy.slate, copy.away, copy.home, copy.firstPitch].map((title) => (
                <th key={title} scope="col">
                  {title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {value.preview.map(({ slate, away, home, scheduledAt, timeZone }, index) => (
              <tr key={index}>
                <td>{slate}</td>
                <td>{away}</td>
                <td>{home}</td>
                <td>
                  {scheduledAt === null
                    ? copy.constant
                    : new Date(scheduledAt).toLocaleString(undefined, {
                        timeZone,
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      }) + ` · ${timeZone}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
