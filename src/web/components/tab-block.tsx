import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import '#styles/tab-block.css';

type Tab<Key> = { id: Key; label: string; content: ReactNode };

export function TabBlock<Key extends string>({ label, tabs, selected, onSelect }: {
  label: string; tabs: readonly Tab<Key>[]; selected: Key; onSelect: (id: Key) => void;
}) {
  const prefix = useId();
  const buttons = useRef(new Map<Key, HTMLButtonElement>());

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case 'ArrowRight': next = (index + 1) % tabs.length; break;
      case 'ArrowLeft': next = (index - 1 + tabs.length) % tabs.length; break;
      case 'Home': next = 0; break;
      case 'End': next = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    const id = tabs[next].id;
    buttons.current.get(id)?.focus();
    onSelect(id);
  }

  return <div className="tab-block">
    <div className="tab-block-options" role="tablist" aria-label={label}>
      {tabs.map(({ id, label: text }, index) => <button key={id} type="button" role="tab" id={`${prefix}-${id}-tab`}
        ref={(node) => { if (node) buttons.current.set(id, node); else buttons.current.delete(id); }}
        aria-controls={`${prefix}-${id}-panel`} aria-selected={selected === id} tabIndex={selected === id ? 0 : -1}
        onClick={() => onSelect(id)} onKeyDown={(event) => onKeyDown(event, index)}>{text}</button>)}
    </div>
    {tabs.map(({ id, content }) => <div key={id} className="tab-block-panel" role="tabpanel" id={`${prefix}-${id}-panel`}
      aria-labelledby={`${prefix}-${id}-tab`} hidden={selected !== id} tabIndex={0}>{selected === id && content}</div>)}
  </div>;
}
