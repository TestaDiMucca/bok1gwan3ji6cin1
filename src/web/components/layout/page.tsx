import type { ReactNode } from 'react';
import { Breadcrumb, type BreadcrumbLink } from '#components/navigation/breadcrumb';
import '#styles/layout/page.css';

/** The shared, keyboard-focusable landmark for a complete page. */
export function PageLayout({
  children,
  className = '',
  wide = false,
  accent,
}: {
  children: ReactNode;
  className?: string;
  wide?: boolean;
  accent?: string;
}) {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className={`layout-page${wide ? ' layout-page-wide' : ''} ${className}`}
      data-accent={accent}
    >
      {children}
    </main>
  );
}

/** A page or nested view heading; callers supply the appropriate heading level. */
export function PageHeader({
  children,
  className = '',
  detail = false,
}: {
  children: ReactNode;
  className?: string;
  detail?: boolean;
}) {
  return (
    <header className={`layout-header${detail ? ' layout-header-detail' : ''} ${className}`}>
      {children}
    </header>
  );
}

export function BreadcrumbPageHeader({
  links,
  current,
  children,
  className,
  detail = false,
}: {
  links: readonly BreadcrumbLink[];
  current: string;
  children: ReactNode;
  className?: string;
  detail?: boolean;
}) {
  return (
    <PageHeader className={className} detail={detail}>
      <Breadcrumb links={links} current={current} />
      {children}
    </PageHeader>
  );
}
