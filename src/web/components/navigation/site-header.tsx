import { Link, useLocation } from 'react-router';
import { managementCopy } from '#copy/en/management';
import { leagueCopy as copy } from '#copy/en/league';
import '#styles/controls/site-header.css';

export function SiteHeader({
  exhibition,
  directory = false,
  home = false,
}: {
  exhibition?: 'page' | 'location';
  directory?: boolean;
  home?: boolean;
}) {
  const { pathname } = useLocation();
  const league = /^\/(?:league|leagues)(?:\/|$)/.test(pathname);
  const managing = /^\/(?:manage|admin)(?:\/|$)/.test(pathname);
  return (
    <>
      <a className="site-skip-link" href="#main-content">
        {copy.skipToContent}
      </a>
      <header className="site-header">
        <div className="site-header-inner">
          <Link className="site-wordmark" to="/" aria-current={home ? 'page' : undefined}>
            {copy.brand}
          </Link>
          <nav aria-label={copy.mainNavigation}>
            <Link
              className="site-utility"
              to="/leagues"
              aria-current={directory ? 'page' : league ? 'location' : undefined}
            >
              {copy.directory}
            </Link>
            <Link className="site-utility" to="/exhibition" aria-current={exhibition}>
              {copy.exhibition}
            </Link>
            <Link
              className="site-utility"
              to="/world"
              aria-current={pathname === '/world' ? 'page' : undefined}
            >
              {managementCopy.world}
            </Link>
            <Link
              className="site-utility"
              to="/manage"
              aria-current={pathname === '/manage' ? 'page' : managing ? 'location' : undefined}
            >
              {managementCopy.manage}
            </Link>
          </nav>
        </div>
      </header>
    </>
  );
}
