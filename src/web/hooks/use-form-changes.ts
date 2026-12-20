import { useRef, useState } from 'react';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';

/** Dialog navigation owns leaving protection; each form tracks only its own edits. */
export function useFormChanges() {
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const owners = useRef<Record<string, boolean>>({});
  const editor = useEditorNavigation();
  const blocked = Object.values(dirty).some(Boolean);
  function mark(id: string, next: boolean) {
    owners.current = { ...owners.current, [id]: next };
    setDirty(owners.current);
    editor?.mark(Object.values(owners.current).some(Boolean));
  }
  return { dirty, blocked, mark };
}
