import { leagueCopy } from '#copy/en/league';
import '#styles/breadcrumb.css';

export type BreadcrumbLink = { href: string; label: string };

export function Breadcrumb({ links, current }: { links: readonly BreadcrumbLink[]; current: string }) {
  return (
    <nav className="breadcrumb" aria-label={leagueCopy.breadcrumb}>
      <ol>
        {links.map(({ href, label }) => <li key={href}><a href={href}>{label}</a></li>)}
        <li><span aria-current="page">{current}</span></li>
      </ol>
    </nav>
  );
}
