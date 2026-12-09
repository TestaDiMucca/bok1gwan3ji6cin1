import { SelectField } from '#components/ui/controls';
import { leagueClasses, type LeagueClass } from '#models/league/classification';
import { classificationCopy as copy } from '#copy/en/classification';

export function ClassificationField({
  value = 'sun',
  locked = false,
}: {
  value?: LeagueClass;
  locked?: boolean;
}) {
  return (
    <SelectField label={copy.label} name="classification" defaultValue={value} disabled={locked}>
      {leagueClasses.map((entry) => (
        <option value={entry} key={entry}>
          {copy.classes[entry]}
        </option>
      ))}
    </SelectField>
  );
}
export function MottoField({ value }: { value?: string }) {
  return (
    <label>
      {copy.motto}
      <input name="motto" maxLength={160} defaultValue={value} />
    </label>
  );
}
