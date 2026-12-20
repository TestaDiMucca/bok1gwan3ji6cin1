import { useEditorSession } from './session.tsx';
import { useOverlayContainer } from '#components/ui/dialog';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { EllipsisVertical } from 'lucide-react';
import type { ReactNode, RefObject } from 'react';
import { Link } from 'react-router';
import { editorCopy } from '#copy/en/editors';
import '#styles/controls/ui-controls.css';
import '#styles/layout/page.css';

export interface EntityAdminAction {
  readonly id: string;
  readonly label: string;
  readonly onSelect: () => void;
  readonly disabled?: boolean;
}

export function EntityAdminTitle({
  editTo,
  entity,
  children,
  actions,
  triggerRef,
}: {
  editTo: string;
  entity: string;
  children: ReactNode;
  actions?: readonly EntityAdminAction[];
  triggerRef?: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <div className="entity-title-row">
      <EntityAdminMenu editTo={editTo} entity={entity} actions={actions} triggerRef={triggerRef} />
      {children}
    </div>
  );
}

export function EntityAdminMenu({
  editTo,
  entity,
  actions = [],
  triggerRef,
}: {
  editTo: string;
  entity: string;
  actions?: readonly EntityAdminAction[];
  triggerRef?: RefObject<HTMLButtonElement | null>;
}) {
  const { session } = useEditorSession();
  const container = useOverlayContainer();
  if (session?.account.role !== 'admin') return null;
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger
        ref={triggerRef}
        className="site-menu-trigger entity-admin-menu-trigger"
        aria-label={editorCopy.actionsFor(entity)}
      >
        <EllipsisVertical size={20} aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.Content
          className="ui-dropdown"
          align="start"
          sideOffset={4}
          collisionPadding={8}
        >
          <DropdownMenu.Item asChild>
            <Link className="ui-dropdown-item ui-dropdown-link" to={editTo}>
              <span aria-hidden="true" />
              {editorCopy.edit}
            </Link>
          </DropdownMenu.Item>
          {actions.length > 0 && <DropdownMenu.Separator className="ui-dropdown-separator" />}
          {actions.map((action) => (
            <DropdownMenu.Item
              key={action.id}
              className="ui-dropdown-item"
              disabled={action.disabled}
              onSelect={action.onSelect}
            >
              <span aria-hidden="true" />
              {action.label}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
