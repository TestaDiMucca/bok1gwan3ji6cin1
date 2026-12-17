import { adminCopy as copy } from '#copy/en/admin';
import { FieldTooltip, TooltipScope } from '#components/ui/menu-controls';
import { Info } from 'lucide-react';

type RestSegment = { readonly left: number; readonly width: number };

export function RestHoursTimeline({
  start,
  end,
  timeZone,
}: {
  start: string;
  end: string;
  timeZone: string;
}) {
  const segments = restSegments(start, end);
  const configured = segments.length > 0;
  const label = configured ? copy.restTimelineRange(start, end, timeZone) : copy.restTimelineEmpty;
  const ticks = [0, 25, 50, 75, 100];

  return (
    <div className="rest-hours-visualizer">
      <p className="management-subtext">
        {copy.restTimeline(timeZone)}{' '}
        <TooltipScope>
          <FieldTooltip label={copy.restTimeHelpLabel} text={copy.restTimeHelp}>
            <button
              type="button"
              className="management-field-help"
              aria-label={copy.restTimeHelpLabel}
            >
              <Info size={16} aria-hidden="true" />
            </button>
          </FieldTooltip>
        </TooltipScope>
      </p>
      <div className="rest-hours-track" role="img" aria-label={label}>
        {segments.map(({ left, width }, index) => (
          <span
            key={index}
            className="rest-hours-window"
            style={{ left: `${left}%`, width: `${width}%` }}
          />
        ))}
        {ticks.map((tick) => (
          <span key={tick} className="rest-hours-tick" style={{ left: `${tick}%` }} />
        ))}
      </div>
      <div className="rest-hours-labels" aria-hidden="true">
        {['00:00', '06:00', '12:00', '18:00', '24:00'].map((time) => (
          <span key={time}>{time}</span>
        ))}
      </div>
    </div>
  );
}

function restSegments(start: string, end: string): RestSegment[] {
  if (!start || !end || start === end) return [];
  const from = minuteOfDay(start);
  const to = minuteOfDay(end);
  if (from < to) return [{ left: (from / 1440) * 100, width: ((to - from) / 1440) * 100 }];
  return [
    { left: 0, width: (to / 1440) * 100 },
    { left: (from / 1440) * 100, width: ((1440 - from) / 1440) * 100 },
  ];
}

function minuteOfDay(time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours! * 60 + minutes!;
}
