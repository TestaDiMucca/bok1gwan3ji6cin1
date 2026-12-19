import { Link, type To } from 'react-router';

export function PageNavigation({
  label,
  links,
}: {
  label: string;
  links: readonly { id: string; label: string; to: To; active: boolean }[];
}) {
  return (
    <nav className="league-nav" aria-label={label}>
      {links.map(({ id, label: text, to, active }) => (
        <Link key={id} to={to} aria-current={active ? 'page' : undefined}>
          {text}
        </Link>
      ))}
    </nav>
  );
}
