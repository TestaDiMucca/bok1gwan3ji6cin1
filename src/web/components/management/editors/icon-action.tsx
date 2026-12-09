import { Trash2 } from 'lucide-react';
import type { ButtonHTMLAttributes } from 'react';
export function DeleteAction({
  label,
  ...props
}: { label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className="management-icon-button editor-delete"
      aria-label={label}
      title={label}
      {...props}
    >
      <Trash2 size={16} aria-hidden="true" />
    </button>
  );
}
