import { FieldTooltip, TooltipScope } from './menu-controls.tsx';
import type { ComponentProps, ReactNode } from 'react';
import '#styles/controls/ui-controls.css';

export function ControlRow({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`ui-control-row ${className}`}>{children}</div>;
}

export function FilterBar({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return <ControlRow className={`ui-filter-bar ${className}`}>{children}</ControlRow>;
}

export function SelectField({
  label,
  children,
  hideLabel = false,
  ...props
}: ComponentProps<'select'> & { label: string; hideLabel?: boolean }) {
  return (
    <label className="ui-select-field">
      <span className={hideLabel ? 'visually-hidden' : undefined}>{label}</span>
      <select className="ui-control" {...props}>
        {children}
      </select>
    </label>
  );
}

export function SwitchField({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      className="ui-switch-field"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
    >
      <span className="ui-switch-track" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

export function SegmentedFilter<Key extends string>({
  label,
  options,
  value,
  change,
  help,
}: {
  label: string;
  help?: string;
  options: readonly { value: Key; label: string; disabled?: boolean }[];
  value: Key;
  change: (value: Key) => void;
}) {
  return (
    <div className="tab-block-options" role="group" aria-label={label}>
      {options.map((option) => {
        const button = (
          <button
            type="button"
            key={option.value}
            aria-pressed={option.value === value}
            disabled={option.disabled}
            onClick={() => change(option.value)}
          >
            {option.label}
          </button>
        );
        return help ? (
          <TooltipScope key={option.value}>
            <FieldTooltip label={option.label} text={help} delayDuration={700}>
              {button}
            </FieldTooltip>
          </TooltipScope>
        ) : (
          button
        );
      })}
    </div>
  );
}
