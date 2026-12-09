import * as Dialog from '@radix-ui/react-dialog';
import { createContext, useContext, useState, type ReactNode, type RefObject } from 'react';
import { X } from 'lucide-react';
import { editorCopy as copy } from '#copy/en/editors';
import '#styles/controls/dialog.css';

const OverlayContainer = createContext<HTMLElement | undefined>(undefined);
export function useOverlayContainer() {
  return useContext(OverlayContainer);
}

export function Modal({
  title,
  children,
  onClose,
  back,
  restoreFocus,
  busy = false,
  className = '',
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  back?: () => void;
  restoreFocus: RefObject<HTMLButtonElement | null>;
  busy?: boolean;
  className?: string;
}) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="ui-dialog-overlay" />
        <Dialog.Content
          ref={setContainer}
          className={`ui-dialog ${className}`}
          aria-describedby={undefined}
          onPointerDownOutside={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            restoreFocus.current?.focus();
          }}
        >
          <header className="ui-dialog-heading">
            {back && (
              <button type="button" onClick={back} disabled={busy}>
                {copy.back}
              </button>
            )}
            <Dialog.Title>{title}</Dialog.Title>
            <button type="button" onClick={onClose} disabled={busy} aria-label={copy.close}>
              <X aria-hidden="true" size={20} />
            </button>
          </header>
          <OverlayContainer.Provider value={container ?? undefined}>
            {children}
          </OverlayContainer.Provider>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
