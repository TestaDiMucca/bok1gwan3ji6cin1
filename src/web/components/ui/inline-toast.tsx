import { useEffect, useState } from 'react';
import '#styles/controls/ui-controls.css';

export type ToastNotice = { readonly sequence: number } & (
  | { readonly message: string }
  | { readonly lines: readonly { readonly text: string; readonly muted?: boolean }[] }
);

export function InlineToast({
  label,
  notice,
  durationMs = 2000,
  className = '',
}: {
  label: string;
  notice: ToastNotice | null;
  durationMs?: number;
  className?: string;
}) {
  const [expired, expire] = useState<number>();
  const sequence = notice?.sequence;
  useEffect(() => {
    if (sequence === undefined) return;
    const timer = window.setTimeout(() => expire(sequence), durationMs);
    return () => window.clearTimeout(timer);
  }, [sequence, durationMs]);
  return (
    <div
      className={`ui-inline-toast ${className}`}
      role="status"
      aria-label={label}
      aria-atomic="true"
    >
      {notice && sequence !== expired && (
        <div className="ui-toast-content">
          {'message' in notice
            ? notice.message
            : notice.lines.map(({ text, muted }, index) => (
                <div key={index} className={muted ? 'ui-toast-muted' : undefined}>
                  {text}
                </div>
              ))}
        </div>
      )}
    </div>
  );
}
