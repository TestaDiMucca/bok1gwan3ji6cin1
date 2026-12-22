import * as Accordion from '@radix-ui/react-accordion';
import { ChevronDown } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import '#styles/controls/accordion.css';

export function AccordionGroup({
  children,
  defaultOpen = [],
}: {
  children: ReactNode;
  defaultOpen?: string[];
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Accordion.Root
      type="multiple"
      value={open}
      onValueChange={setOpen}
      className="ui-accordion management-wide"
      onInvalidCapture={(event) => {
        const title = (event.target as HTMLElement).closest<HTMLElement>('[data-accordion-section]')
          ?.dataset.accordionSection;
        if (title) setOpen((current) => (current.includes(title) ? current : [...current, title]));
      }}
    >
      {children}
    </Accordion.Root>
  );
}
export function AccordionSection({
  title,
  value = title,
  children,
}: {
  title: string;
  value?: string;
  children: ReactNode;
}) {
  return (
    <Accordion.Item value={value} className="ui-accordion-item" data-accordion-section={value}>
      <Accordion.Header>
        <Accordion.Trigger>
          {title}
          <ChevronDown aria-hidden="true" size={18} />
        </Accordion.Trigger>
      </Accordion.Header>
      <Accordion.Content forceMount className="ui-accordion-content">
        <div>{children}</div>
      </Accordion.Content>
    </Accordion.Item>
  );
}
