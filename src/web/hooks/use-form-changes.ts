import { useState } from 'react';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';

/** Dialog navigation owns leaving protection; each form tracks only its own edits. */
export function useFormChanges() {
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const editor = useEditorNavigation();
  const blocked = Object.values(dirty).some(Boolean);
  function mark(id: string, next: boolean) {
    setDirty((previous) => ({ ...previous, [id]: next }));
    editor?.mark(next);
  }
  return { dirty, blocked, mark };
}
