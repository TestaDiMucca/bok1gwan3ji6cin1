import { useOverlayContainer } from './dialog.tsx';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as Tooltip from '@radix-ui/react-tooltip';
import { Ellipsis } from 'lucide-react';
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
  const container = useOverlayContainer();
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className="ui-control">
        {label} <span aria-hidden="true">▾</span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container}>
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

export function SiteMenu({
  label,
  exhibitionLabel,
  exhibitionSingleLabel,
  exhibitionTournamentLabel,
  exhibitionCurrent,
  exhibitionTournamentCurrent,
  manageLabel,
  settingsLabel,
  settingsCurrent,
  signInLabel,
  signInCurrent,
  current,
  signOutLabel,
  signOut,
  pending,
  worldChoices,
  worldLabel,
}: {
  worldChoices?: { id: string; label: string; href: string; selected: boolean }[];
  worldLabel?: string;
  label: string;
  exhibitionLabel: string;
  exhibitionSingleLabel: string;
  exhibitionTournamentLabel: string;
  exhibitionCurrent?: 'page' | 'location';
  exhibitionTournamentCurrent: boolean;
  manageLabel?: string;
  settingsLabel: string;
  settingsCurrent: boolean;
  signInLabel?: string;
  signInCurrent?: boolean;
  current: boolean;
  signOutLabel?: string;
  signOut?: () => void;
  pending?: boolean;
}) {
  const container = useOverlayContainer();
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className="site-menu-trigger" aria-label={label}>
        <Ellipsis size={20} aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.Content
          className="ui-dropdown"
          align="end"
          sideOffset={4}
          collisionPadding={8}
        >
          <DropdownMenu.Sub>
            <DropdownMenu.SubTrigger
              className="ui-dropdown-item ui-dropdown-exhibition-trigger"
              aria-current={exhibitionCurrent === 'page' ? 'page' : exhibitionCurrent}
            >
              <span aria-hidden="true" />
              <span>{exhibitionLabel}</span>
              <span aria-hidden="true">▸</span>
            </DropdownMenu.SubTrigger>
            <DropdownMenu.Portal container={container}>
              <DropdownMenu.SubContent className="ui-dropdown" sideOffset={4}>
                <DropdownMenu.Item asChild>
                  <Link
                    className="ui-dropdown-item ui-dropdown-link"
                    to="/exhibition"
                    aria-current={exhibitionCurrent === 'page' ? 'page' : undefined}
                  >
                    <span aria-hidden="true" />
                    {exhibitionSingleLabel}
                  </Link>
                </DropdownMenu.Item>
                <DropdownMenu.Item asChild>
                  <Link
                    className="ui-dropdown-item ui-dropdown-link"
                    to="/exhibition/tournament"
                    aria-current={exhibitionTournamentCurrent ? 'page' : undefined}
                  >
                    <span aria-hidden="true" />
                    {exhibitionTournamentLabel}
                  </Link>
                </DropdownMenu.Item>
              </DropdownMenu.SubContent>
            </DropdownMenu.Portal>
          </DropdownMenu.Sub>
          {worldChoices && (
            <DropdownMenu.Sub>
              <DropdownMenu.SubTrigger className="ui-dropdown-item ui-dropdown-world-trigger">
                <span aria-hidden="true" />
                <span>{worldLabel}</span>
                <span aria-hidden="true">▸</span>
              </DropdownMenu.SubTrigger>
              <DropdownMenu.Portal container={container}>
                <DropdownMenu.SubContent className="ui-dropdown ui-dropdown-worlds" sideOffset={4}>
                  {worldChoices.map((world) => (
                    <DropdownMenu.Item asChild key={world.id}>
                      <a
                        className="ui-dropdown-item ui-dropdown-world"
                        href={world.href}
                        aria-current={world.selected ? 'location' : undefined}
                      >
                        <span aria-hidden="true">{world.selected ? '✓' : ''}</span>
                        <span>{world.label}</span>
                      </a>
                    </DropdownMenu.Item>
                  ))}
                </DropdownMenu.SubContent>
              </DropdownMenu.Portal>
            </DropdownMenu.Sub>
          )}
          {manageLabel && (
            <>
              <DropdownMenu.Separator className="ui-dropdown-separator" />
              <DropdownMenu.Item asChild>
                <Link
                  className="ui-dropdown-item ui-dropdown-link"
                  to="/manage"
                  aria-current={current ? 'location' : undefined}
                >
                  <span aria-hidden="true" />
                  {manageLabel}
                </Link>
              </DropdownMenu.Item>
            </>
          )}
          <DropdownMenu.Separator className="ui-dropdown-separator" />
          <DropdownMenu.Item asChild>
            <Link
              className="ui-dropdown-item ui-dropdown-link"
              to="/settings"
              aria-current={settingsCurrent ? 'page' : undefined}
            >
              <span aria-hidden="true" />
              {settingsLabel}
            </Link>
          </DropdownMenu.Item>
          {signInLabel && (
            <>
              <DropdownMenu.Separator className="ui-dropdown-separator" />
              <DropdownMenu.Item asChild>
                <Link
                  className="ui-dropdown-item ui-dropdown-link"
                  to="/sign-in"
                  aria-current={signInCurrent ? 'page' : undefined}
                >
                  <span aria-hidden="true" />
                  {signInLabel}
                </Link>
              </DropdownMenu.Item>
            </>
          )}
          {signOut && (
            <>
              <DropdownMenu.Separator className="ui-dropdown-separator" />
              <DropdownMenu.Item className="ui-dropdown-item" disabled={pending} onSelect={signOut}>
                <span aria-hidden="true" />
                {signOutLabel}
              </DropdownMenu.Item>
            </>
          )}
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
  optionLabel,
  optionHelp,
  disabledOption,
}: {
  label: string;
  summary: string;
  name: string;
  options: readonly string[];
  selected: readonly string[];
  change: (selected: string[]) => void;
  optionLabel?: (option: string) => string;
  optionHelp?: (option: string) => string;
  disabledOption?: (option: string) => boolean;
}) {
  const container = useOverlayContainer();
  return (
    <div className="ui-select-field ui-multi-select">
      <Tooltip.Provider delayDuration={500} skipDelayDuration={0}>
        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger className="ui-control" aria-label={label}>
            {summary} <span aria-hidden="true">▾</span>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal container={container}>
            <DropdownMenu.Content className="ui-dropdown" align="start" sideOffset={4}>
              {options.map((option) => {
                const item = (
                  <DropdownMenu.CheckboxItem
                    className="ui-dropdown-item"
                    disabled={disabledOption?.(option)}
                    checked={selected.includes(option)}
                    onSelect={(event) => event.preventDefault()}
                    onCheckedChange={(checked) =>
                      change(
                        checked
                          ? [...selected, option]
                          : selected.filter((value) => value !== option),
                      )
                    }
                  >
                    <span aria-hidden="true">
                      <DropdownMenu.ItemIndicator>✓</DropdownMenu.ItemIndicator>
                    </span>
                    {optionLabel?.(option) ?? option}
                  </DropdownMenu.CheckboxItem>
                );
                return optionHelp ? (
                  <Tooltip.Root key={option}>
                    <Tooltip.Trigger asChild>{item}</Tooltip.Trigger>
                    <Tooltip.Portal container={container}>
                      <Tooltip.Content className="ui-tooltip" side="right" sideOffset={5}>
                        {optionHelp(option)}
                      </Tooltip.Content>
                    </Tooltip.Portal>
                  </Tooltip.Root>
                ) : (
                  <span key={option}>{item}</span>
                );
              })}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </Tooltip.Provider>
      {selected.map((value) => (
        <input key={value} type="hidden" name={name} value={value} />
      ))}
    </div>
  );
}

export function TooltipScope({ children }: { children: ReactNode }) {
  return <Tooltip.Provider delayDuration={250}>{children}</Tooltip.Provider>;
}

export function FieldTooltip({
  label,
  text,
  children,
  delayDuration,
}: {
  label: string;
  text: string;
  children?: ReactNode;
  delayDuration?: number;
}) {
  const container = useOverlayContainer();
  return (
    <Tooltip.Root delayDuration={delayDuration}>
      <Tooltip.Trigger asChild>
        {children ?? (
          <span className="ui-tooltip-trigger" tabIndex={0}>
            {label}
          </span>
        )}
      </Tooltip.Trigger>
      <Tooltip.Portal container={container}>
        <Tooltip.Content className="ui-tooltip" sideOffset={5}>
          {text}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function RichTooltip({
  children,
  content,
  onOpenChange,
  label,
  tooltipClassName,
}: {
  children: ReactNode;
  content: ReactNode;
  onOpenChange?: (open: boolean) => void;
  label: string;
  tooltipClassName?: string;
}) {
  const container = useOverlayContainer();
  return (
    <Tooltip.Provider delayDuration={450} skipDelayDuration={0}>
      <Tooltip.Root onOpenChange={onOpenChange}>
        <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
        <Tooltip.Portal container={container}>
          <Tooltip.Content
            className={`ui-tooltip player-preview-tooltip ${tooltipClassName ?? ''}`}
            sideOffset={8}
            collisionPadding={12}
            aria-label={label}
          >
            {content}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
