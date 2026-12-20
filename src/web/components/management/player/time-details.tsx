import type { PlayerTimeView } from '#models/time-progression';
import { editorCopy as copy } from '#copy/en/editors';
import { managementCopy } from '#copy/en/management';
import { FieldTooltip, TooltipScope } from '#components/ui/menu-controls';

export function timeSkillLabel(key: string) {
  const labels: Record<string, string> = managementCopy.ratingLabels;
  return labels[key] ?? key;
}

export function TimeDetails({ data }: { data: PlayerTimeView }) {
  const rows = [
    [copy.age, data.age, copy.ageMeaning],
    [copy.potential, data.potential, copy.potentialMeaning],
    [copy.readiness, data.readiness, copy.readinessMeaning],
    [copy.peak, data.peak, copy.peakMeaning],
    [copy.injuryBurden, data.burden ?? copy.unavailable, copy.burdenMeaning],
    [copy.durationFactor, data.durationFactor, copy.durationMeaning],
    [copy.pendingReview, data.pending ?? '—', copy.reviewMeaning],
  ] as const;
  return (
    <div className="time-details">
      <TooltipScope>
        <div className="table-scroll">
          <table className="season-stats">
            <thead>
              <tr>
                <th>{copy.property}</th>
                <th>{copy.value}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, value, meaning]) => (
                <tr key={label}>
                  <th scope="row">
                    <FieldTooltip label={String(label)} text={meaning} />
                  </th>
                  <td>{typeof value === 'number' ? Number(value.toFixed(3)) : value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </TooltipScope>
      <h3>{copy.skill}</h3>
      <div className="table-scroll">
        <table className="season-stats">
          <thead>
            <tr>
              <th>{copy.skill}</th>
              <th>{copy.base}</th>
              <th>{copy.ageModifier}</th>
              <th>{copy.computed}</th>
              <th>{copy.adminOverride}</th>
            </tr>
          </thead>
          <tbody>
            {data.skills.map((skill) => (
              <tr key={skill.key}>
                <th scope="row">{timeSkillLabel(skill.key)}</th>
                <td>{skill.base.toFixed(3)}</td>
                <td>{skill.ageModifier.toFixed(3)}</td>
                <td>{skill.computed.toFixed(3)}</td>
                <td>{skill.override ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3>{copy.exposure}</h3>
      {data.years.length ? (
        <div className="table-scroll">
          <table className="season-stats">
            <thead>
              <tr>
                <th>{copy.year}</th>
                <th>{copy.scheduled}</th>
                <th>{copy.missed}</th>
              </tr>
            </thead>
            <tbody>
              {data.years.map((year) => (
                <tr key={year.year}>
                  <th scope="row">{year.year}</th>
                  <td>{year.scheduled}</td>
                  <td>{year.missed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>{copy.unavailable}</p>
      )}
    </div>
  );
}
