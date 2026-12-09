import { Link } from 'react-router';
import { leagueCopy as copy } from '#copy/en/league';
import '#styles/home.css';

export function HomePage() {
  return (
    <main className="home-page" id="main-content" tabIndex={-1}>
      <h1>{copy.brand}</h1>
      <p>{copy.homeIntro}</p>
      <div className="home-actions">
        <Link className="home-primary" to="/leagues">
          {copy.browseLeagues}
        </Link>
        <Link to="/exhibition">{copy.watchExhibition}</Link>
      </div>
    </main>
  );
}
