import { MultiSelectDropdown } from '#components/ui/menu-controls';
import { disciplineCopy as copy } from '#copy/en/discipline';
import { tacticsForRole, type Tactic } from '#models/discipline';

export function DisciplineEditor({
  role,
  selected,
  change,
}: {
  role: 'batter' | 'pitcher';
  selected?: readonly Tactic[];
  change: (values: Tactic[]) => void;
}) {
  if (!selected) return null;
  return (
    <fieldset className="management-fields">
      <legend>{copy.title}</legend>
      <div className="management-dropdown-field">
        <MultiSelectDropdown
          label={copy.tendencies}
          name="disciplineTactics"
          summary={copy.selected(selected.length)}
          options={tacticsForRole[role]}
          selected={selected}
          optionLabel={(key) => copy.tactics[key as Tactic]}
          change={(keys) => change(keys as Tactic[])}
        />
      </div>
    </fieldset>
  );
}
