import { useEffect } from 'react';
import '#styles/controls/ui-controls.css';

export type ToastNotice = { readonly sequence: number; readonly kind: 'field' | 'batter' } & (
  | { readonly message: string }
  | { readonly lines: readonly { readonly text: string; readonly muted?: boolean }[] }
);

export function InlineToast({
  label,
  notices,
  onExpire,
  durationMs = 2000,
  className = '',
}: {
  label: string;
  notices: readonly ToastNotice[];
  onExpire?: (notice: ToastNotice) => void;
  durationMs?: number;
  className?: string;
}) {
  return (
    <div
      className={`ui-inline-toast ${className}`}
      role="status"
      aria-label={label}
      aria-atomic="false"
    >
      {notices.map((notice) => (
        <ToastMessage
          key={`${notice.kind}-${notice.sequence}`}
          notice={notice}
          durationMs={durationMs}
          onExpire={onExpire}
        />
      ))}
    </div>
  );
}

function ToastMessage({
  notice,
  durationMs,
  onExpire,
}: {
  notice: ToastNotice;
  durationMs: number;
  onExpire?: (notice: ToastNotice) => void;
}) {
  useEffect(() => {
    const timer = window.setTimeout(() => onExpire?.(notice), durationMs);
    return () => window.clearTimeout(timer);
  }, [notice, durationMs, onExpire]);

  return (
    <div className="ui-toast-content">
      {'message' in notice
        ? notice.message
        : notice.lines.map(({ text, muted }, index) => (
            <div key={index} className={muted ? 'ui-toast-muted' : undefined}>
              {text}
            </div>
          ))}
    </div>
  );
}
