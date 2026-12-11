import { useEffect } from 'react';
import { Toaster, toast } from 'sonner';
import '#styles/controls/notify.css';

export function AppToaster() {
  return <Toaster position="bottom-right" closeButton className="ui-toaster" />;
}

/** Sends a message to the toaster whenever it changes; renders nothing. */
export function Notify({
  message,
  kind = 'success',
  action,
}: {
  message: string | undefined;
  kind?: 'success' | 'error';
  action?: { label: string; onClick: () => void };
}) {
  const actionLabel = action?.label;
  useEffect(() => {
    if (!message) return;
    const options = {
      id: message,
      action: action && { label: action.label, onClick: action.onClick },
      duration: kind === 'error' ? Infinity : 4000,
    };
    if (kind === 'error') toast.error(message, options);
    else toast.success(message, options);
    // The action callback is read when the message changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message, kind, actionLabel]);
  return null;
}
