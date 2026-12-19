import '#styles/cities.css';
import type { CityAttendance, CityEvent } from '#models/world/civic-economy';
import { civicEconomyCopy as copy } from '#copy/en/civic-economy';

export function CityEvents({
  events,
  cancel,
  pending = false,
}: {
  events: readonly CityEvent[];
  cancel?: (event: CityEvent) => void;
  pending?: boolean;
}) {
  return events.length ? (
    <ul className="city-detail-cards city-park-list">
      {events.map((event) => (
        <li key={event.id}>
          <strong>{event.name}</strong>
          <time dateTime={event.day}>{event.day}</time>
          {event.cancelled ? (
            <span>{copy.cancelled}</span>
          ) : (
            cancel && (
              <button type="button" disabled={pending} onClick={() => cancel(event)}>
                {copy.cancel}
              </button>
            )
          )}
        </li>
      ))}
    </ul>
  ) : (
    <p>{copy.noEvents}</p>
  );
}

export function CityAttendancePanel({ attendance }: { attendance: readonly CityAttendance[] }) {
  return (
    <section className="league-panel" aria-labelledby="city-attendance-heading">
      <h2 id="city-attendance-heading">{copy.attendance}</h2>
      {attendance.length ? (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">{copy.club}</th>
                <th scope="col">{copy.date}</th>
                <th scope="col">{copy.dateSource}</th>
                <th scope="col">{copy.admissions}</th>
                <th scope="col">{copy.capacity}</th>
              </tr>
            </thead>
            <tbody>
              {attendance.map((row) => (
                <tr key={row.gameId}>
                  <th scope="row">{row.club}</th>
                  <td>{row.day}</td>
                  <td>{row.dated ? copy.scheduled : copy.completed}</td>
                  <td>{row.admissions.toLocaleString('en')}</td>
                  <td>{row.capacity.toLocaleString('en')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>{copy.noAttendance}</p>
      )}
    </section>
  );
}
