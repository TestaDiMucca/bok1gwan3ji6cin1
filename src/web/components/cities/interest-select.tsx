import { MultiSelectDropdown } from '#components/ui/menu-controls';
import { useManagementRead } from '#hooks/use-management';
import { ReadStatus } from '#components/management/forms';
import type { InterestOption } from '#models/world-enrichment';
import { cityCopy as copy } from '#copy/en/cities';
export function InterestSelect({
  value,
  change,
  name = 'interests',
  label = copy.interests,
  maxSelected = 6,
}: {
  value: readonly string[];
  change: (value: string[]) => void;
  name?: string;
  label?: string;
  maxSelected?: number;
}) {
  const read = useManagementRead<InterestOption[]>('/api/interests');
  if (!read.data)
    return (
      <>
        {value.map((id) => (
          <input key={id} type="hidden" name={name} value={id} />
        ))}
        <ReadStatus error={read.error} retry={read.refresh} />
      </>
    );
  const labels = new Map(
    read.data.map((entry) => [entry.id, `${entry.name} · ${copy.rarity[entry.rarity]}`]),
  );
  return (
    <MultiSelectDropdown
      label={label}
      name={name}
      summary={copy.selected(value.length)}
      options={read.data.map(({ id }) => id)}
      selected={value}
      optionLabel={(id) => labels.get(id) ?? id}
      disabledOption={(id) => value.length >= maxSelected && !value.includes(id)}
      change={change}
    />
  );
}
