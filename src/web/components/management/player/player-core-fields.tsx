import { managementCopy as copy } from '#copy/en/management';
import { directoryPositions, type PlayerDraft } from '#models/management';
import { SelectField } from '#components/ui/controls';

export const batterPositions: readonly string[] = directoryPositions.filter(
  (position) => position !== 'P',
);

export function PlayerCoreFields({
  player,
  prefix = '',
  onPositionChange,
}: {
  player: PlayerDraft;
  prefix?: string;
  onPositionChange?: (position: string) => void;
}) {
  const text = (key: string) => String(player.profile[key] ?? '');
  return (
    <>
      <label>
        {copy.firstName}
        <input
          name={`${prefix}firstName`}
          defaultValue={text('firstName')}
          maxLength={120}
          required
        />
      </label>
      <label>
        {copy.lastName}
        <input
          name={`${prefix}lastName`}
          defaultValue={text('lastName')}
          maxLength={120}
          required
        />
      </label>
      <label>
        {copy.age}
        <input name={`${prefix}age`} type="number" min="16" max="65" defaultValue={text('age')} />
      </label>
      <SelectField label={copy.bats} name={`${prefix}bats`} defaultValue={text('bats') || 'right'}>
        <option value="left">{copy.left}</option>
        <option value="right">{copy.right}</option>
        <option value="switch">{copy.switch}</option>
      </SelectField>
      <SelectField label={copy.throws} name={`${prefix}throws`} defaultValue={text('throws')}>
        <option value="left">{copy.left}</option>
        <option value="right">{copy.right}</option>
      </SelectField>
      {player.role === 'batter' && (
        <SelectField
          label={copy.position}
          name={`${prefix}position`}
          defaultValue={text('position')}
          onChange={(event) => onPositionChange?.(event.target.value)}
        >
          {batterPositions.map((position) => (
            <option key={position}>{position}</option>
          ))}
        </SelectField>
      )}
    </>
  );
}
