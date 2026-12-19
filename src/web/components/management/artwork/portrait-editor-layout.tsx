import type { ReactNode } from 'react';
import { artworkCopy } from '#copy/en/artwork';

export function PortraitEditorLayout({
  preview,
  label = artworkCopy.portrait,
  children,
}: {
  preview: ReactNode;
  label?: string;
  children: ReactNode;
}) {
  return (
    <fieldset className="management-wide portrait-editor">
      <legend>{label}</legend>
      <div className="portrait-stage">{preview}</div>
      <div className="portrait-controls">{children}</div>
    </fieldset>
  );
}
