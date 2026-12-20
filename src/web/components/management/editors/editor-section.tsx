import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pencil } from 'lucide-react';
import { editorCopy as copy } from '#copy/en/editors';
import { EditorDialog } from './editor-dialog.tsx';
import { IconButton } from '#components/ui/icon-button';

export function EditorSection({
  title,
  summary,
  children,
  action = copy.edit,
  disabled = false,
  onClose,
  inline = false,
  inlineHeading = false,
  actions,
  iconOnly = false,
  initialOpen = false,
  notice,
}: {
  title: string;
  summary?: ReactNode;
  children: ReactNode;
  action?: string;
  disabled?: boolean;
  onClose?: () => void;
  inline?: boolean;
  inlineHeading?: boolean;
  actions?: ReactNode;
  iconOnly?: boolean;
  initialOpen?: boolean;
  notice?: ReactNode;
}) {
  const [content, setContent] = useState(initialOpen);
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
        {inline && inlineHeading && <h3>{title}</h3>}
        <span className="editor-row-actions">
          {action === copy.edit || iconOnly ? (
            <IconButton
              label={action === copy.edit ? copy.editSection(title) : action}
              icon={<Pencil size={16} aria-hidden="true" />}
              ref={trigger}
              disabled={disabled}
              aria-haspopup="dialog"
              onClick={() => setContent(true)}
            />
          ) : (
            <button
              className="management-icon-button"
              ref={trigger}
              type="button"
              disabled={disabled}
              aria-haspopup="dialog"
              onClick={() => setContent(true)}
            >
              {action}
            </button>
          )}
          {actions}
        </span>
      </div>
      {summary}
      {content && (
        <EditorDialog
          title={title}
          notice={notice}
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
