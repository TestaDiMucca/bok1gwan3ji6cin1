import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as Tooltip from '@radix-ui/react-tooltip';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import '#styles/controls/ui-controls.css';

export function NavigationDropdown({
  label,
  options,
}: {
  label: string;
  options: readonly { id: string; label: string; to: string; current?: boolean }[];
}) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className="ui-control">
        {label} <span aria-hidden="true">▾</span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="ui-dropdown"
          align="end"
          sideOffset={4}
          collisionPadding={8}
        >
          {options.map((option) => (
            <DropdownMenu.Item key={option.id} asChild>
              <Link
                className="ui-dropdown-item ui-dropdown-link"
                to={option.to}
                aria-current={option.current ? 'location' : undefined}
              >
                <span aria-hidden="true">{option.current ? '✓' : ''}</span>
                {option.label}
              </Link>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function MultiSelectDropdown({
  label,
  summary,
  name,
  options,
  selected,
  change,
}: {
  label: string;
  summary: string;
  name: string;
  options: readonly string[];
  selected: readonly string[];
  change: (selected: string[]) => void;
}) {
  return (
    <div className="ui-select-field ui-multi-select">
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger className="ui-control" aria-label={label}>
          {summary} <span aria-hidden="true">▾</span>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className="ui-dropdown" align="start" sideOffset={4}>
            {options.map((option) => (
              <DropdownMenu.CheckboxItem
                key={option}
                className="ui-dropdown-item"
                checked={selected.includes(option)}
                onSelect={(event) => event.preventDefault()}
                onCheckedChange={(checked) =>
                  change(
                    checked ? [...selected, option] : selected.filter((value) => value !== option),
                  )
                }
              >
                <span aria-hidden="true">
                  <DropdownMenu.ItemIndicator>✓</DropdownMenu.ItemIndicator>
                </span>
                {option}
              </DropdownMenu.CheckboxItem>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {selected.map((value) => (
        <input key={value} type="hidden" name={name} value={value} />
      ))}
    </div>
  );
}

export function TooltipScope({ children }: { children: ReactNode }) {
  return <Tooltip.Provider delayDuration={250}>{children}</Tooltip.Provider>;
}

export function FieldTooltip({ label, text }: { label: string; text: string }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <span className="ui-tooltip-trigger" tabIndex={0}>
          {label}
        </span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="ui-tooltip" sideOffset={5}>
          {text}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
