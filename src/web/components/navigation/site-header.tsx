import { leagueCopy as copy } from '#copy/en/league';
import '#styles/site-header.css';

export function SiteHeader({ exhibition, directory = false, home = false }: { exhibition?: 'page' | 'location'; directory?: boolean; home?: boolean }) {
  return (
    <>
      <a className="site-skip-link" href="#main-content">{copy.skipToContent}</a>
      <header className="site-header">
        <div className="site-header-inner">
          <a className="site-wordmark" href="/" aria-current={home ? 'page' : undefined}>{copy.brand}</a>
          <nav aria-label={copy.mainNavigation}>
            <a className="site-utility" href="/leagues" aria-current={directory ? 'page' : !home && !exhibition ? 'location' : undefined}>
              {copy.directory}
            </a>
            <a className="site-utility" href="/exhibition" aria-current={exhibition}>
              {copy.exhibition}
            </a>
          </nav>
        </div>
      </header>
    </>
  );
}
