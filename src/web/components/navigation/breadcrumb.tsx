import { Link } from 'react-router';
import { leagueCopy } from '#copy/en/league';
import '#styles/controls/breadcrumb.css';

export type BreadcrumbLink = { href: string; label: string };

export function Breadcrumb({
  links,
  current,
}: {
  links: readonly BreadcrumbLink[];
  current: string;
}) {
  return (
    <nav className="breadcrumb" aria-label={leagueCopy.breadcrumb}>
      <ol>
        {links.map(({ href, label }) => (
          <li key={href}>
            <Link to={href}>{label}</Link>
          </li>
        ))}
        <li>
          <span aria-current="page">{current}</span>
        </li>
      </ol>
    </nav>
  );
}
