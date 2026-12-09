import type { ComponentProps, ReactNode } from 'react';
import '#styles/controls/ui-controls.css';

export function FilterBar({ children }: { children: ReactNode }) {
  return <div className="ui-filter-bar">{children}</div>;
}

export function SelectField({
  label,
  children,
  ...props
}: ComponentProps<'select'> & { label: string }) {
  return (
    <label className="ui-select-field">
      <span>{label}</span>
      <select className="ui-control" {...props}>
        {children}
      </select>
    </label>
  );
}

export function SegmentedFilter<Key extends string>({
  label,
  options,
  value,
  change,
}: {
  label: string;
  options: readonly { value: Key; label: string; disabled?: boolean }[];
  value: Key;
  change: (value: Key) => void;
}) {
  return (
    <div className="tab-block-options" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          type="button"
          key={option.value}
          aria-pressed={option.value === value}
          disabled={option.disabled}
          onClick={() => change(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
