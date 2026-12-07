import { leagueCopy as copy } from '#copy/en/league';
import '#styles/home.css';

export function HomePage() {
  return (
    <main className="home-page" id="main-content" tabIndex={-1}>
      <h1>{copy.brand}</h1>
      <p>{copy.homeIntro}</p>
      <div className="home-actions">
        <a className="home-primary" href="/leagues">{copy.browseLeagues}</a>
        <a href="/exhibition">{copy.watchExhibition}</a>
      </div>
    </main>
  );
}
