import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import '#styles/controls/tab-block.css';
import { FilterBar } from '#components/ui/controls';

type Tab<Key> = { id: Key; label: string; content: ReactNode; disabled?: boolean };

export function TabBlock<Key extends string>({
  label,
  tabs,
  selected,
  onSelect,
  controls,
  trailingControls,
  afterTabs,
  variant = 'segmented',
  bare = false,
}: {
  label: string;
  variant?: 'segmented' | 'underline' | 'subtle';
  /** Renders only the tab buttons, for toggles whose content lives elsewhere. */
  bare?: boolean;
  tabs: readonly Tab<Key>[];
  selected?: Key;
  controls?: ReactNode;
  trailingControls?: ReactNode;
  afterTabs?: ReactNode;
  onSelect: (id: Key) => void;
}) {
  const prefix = useId();
  const buttons = useRef(new Map<Key, HTMLButtonElement>());

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const enabled = tabs.filter((tab) => !tab.disabled);
    const current = enabled.findIndex((tab) => tab.id === tabs[index].id);
    if (!enabled.length || current < 0) return;
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
        next = (current + 1) % enabled.length;
        break;
      case 'ArrowLeft':
        next = (current - 1 + enabled.length) % enabled.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = enabled.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const id = enabled[next].id;
    buttons.current.get(id)?.focus();
    onSelect(id);
  }

  const buttonsView = (
    <div className="tab-block-options" role="tablist" aria-label={label}>
      {tabs.map(({ id, label: text }, index) => (
        <button
          key={id}
          type="button"
          role="tab"
          id={`${prefix}-${id}-tab`}
          ref={(node) => {
            if (node) buttons.current.set(id, node);
            else buttons.current.delete(id);
          }}
          aria-controls={`${prefix}-${id}-panel`}
          aria-selected={selected === id}
          tabIndex={selected === id ? 0 : -1}
          disabled={tabs[index].disabled}
          onClick={() => onSelect(id)}
          onKeyDown={(event) => onKeyDown(event, index)}
        >
          {text}
        </button>
      ))}
    </div>
  );

  if (bare) return buttonsView;

  return (
    <div className={`tab-block${variant === 'segmented' ? '' : ` tab-block-${variant}`}`}>
      {controls || trailingControls ? (
        <FilterBar>
          {controls}
          {buttonsView}
          {trailingControls}
        </FilterBar>
      ) : (
        buttonsView
      )}
      {afterTabs}
      {tabs.map(({ id, content }) => (
        <div
          key={id}
          className="tab-block-panel"
          role="tabpanel"
          id={`${prefix}-${id}-panel`}
          aria-labelledby={`${prefix}-${id}-tab`}
          hidden={selected !== id}
          tabIndex={0}
        >
          {selected === id && content}
        </div>
      ))}
    </div>
  );
}
