import { MultiSelectDropdown } from '#components/ui/menu-controls';
import { useManagementRead } from '#hooks/use-management';
import { ReadStatus } from '#components/management/forms';
import type { InterestOption } from '#models/world-enrichment';
import { cityCopy as copy } from '#copy/en/cities';

interface InterestSelectProps {
  value: readonly string[];
  change: (value: string[]) => void;
  name?: string;
  label?: string;
  maxSelected?: number;
  interests?: readonly InterestOption[];
}

export function InterestSelect({ interests, ...props }: InterestSelectProps) {
  return interests ? (
    <InterestMenu {...props} interests={interests} />
  ) : (
    <ReadInterestMenu {...props} />
  );
}

function ReadInterestMenu(props: Omit<InterestSelectProps, 'interests'>) {
  const read = useManagementRead<InterestOption[]>('/api/interests');
  if (!read.data)
    return (
      <>
        {props.value.map((id) => (
          <input key={id} type="hidden" name={props.name ?? 'interests'} value={id} />
        ))}
        <ReadStatus error={read.error} retry={read.refresh} />
      </>
    );
  return <InterestMenu {...props} interests={read.data} />;
}

function InterestMenu({
  value,
  change,
  name = 'interests',
  label = copy.interests,
  maxSelected = 6,
  interests,
}: Omit<InterestSelectProps, 'interests'> & { interests: readonly InterestOption[] }) {
  const labels = new Map(
    interests.map((entry) => [entry.id, `${entry.name} · ${copy.rarity[entry.rarity]}`]),
  );
  return (
    <MultiSelectDropdown
      label={label}
      name={name}
      summary={copy.selected(value.length)}
      options={interests.map(({ id }) => id)}
      selected={value}
      optionLabel={(id) => labels.get(id) ?? id}
      disabledOption={(id) => value.length >= maxSelected && !value.includes(id)}
      change={change}
    />
  );
}
