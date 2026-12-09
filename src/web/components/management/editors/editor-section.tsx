import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pencil } from 'lucide-react';
import { editorCopy as copy } from '#copy/en/editors';
import { EditorDialog } from './editor-dialog.tsx';

export function EditorSection({
  title,
  summary,
  children,
  action = copy.edit,
  disabled = false,
  onClose,
  inline = false,
  actions,
}: {
  title: string;
  summary?: ReactNode;
  children: ReactNode;
  action?: string;
  disabled?: boolean;
  onClose?: () => void;
  inline?: boolean;
  actions?: ReactNode;
}) {
  const [content, setContent] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const restorePending = useRef(false);
  useEffect(() => {
    if (restorePending.current && !content && !disabled) {
      trigger.current?.focus();
      restorePending.current = false;
    }
  }, [content, disabled]);
  const Wrapper = inline ? 'div' : 'section';
  return (
    <Wrapper
      className={inline ? 'editor-launcher' : 'league-panel management-panel editor-summary'}
    >
      <div className="editor-summary-heading">
        {!inline && <h2>{title}</h2>}
        <span className="editor-row-actions">
          <button
            className="management-icon-button"
            title={action === copy.edit ? copy.editSection(title) : action}
            ref={trigger}
            type="button"
            disabled={disabled}
            aria-haspopup="dialog"
            aria-label={action === copy.edit ? copy.editSection(title) : action}
            onClick={() => setContent(true)}
          >
            {action === copy.edit ? <Pencil size={16} aria-hidden="true" /> : action}
          </button>
          {actions}
        </span>
      </div>
      {summary}
      {content && (
        <EditorDialog
          title={title}
          restoreFocus={trigger}
          close={() => {
            restorePending.current = true;
            setContent(false);
            onClose?.();
          }}
        >
          {children}
        </EditorDialog>
      )}
    </Wrapper>
  );
}
