import { Trash2 } from 'lucide-react';
import type { ButtonHTMLAttributes } from 'react';
import { IconButton } from '#components/ui/icon-button';
export function DeleteAction({
  label,
  ...props
}: { label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <IconButton
      className="editor-delete"
      label={label}
      icon={<Trash2 size={16} aria-hidden="true" />}
      {...props}
    />
  );
}
