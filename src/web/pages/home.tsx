import { PageLayout, PageHeader } from '#components/layout/page';
import { Link } from 'react-router';
import { leagueCopy as copy } from '#copy/en/league';
import '#styles/home.css';

export function HomePage() {
  return (
    <PageLayout className="home-page">
      <PageHeader>
        <h1>{copy.brand}</h1>
      </PageHeader>
      <p>{copy.homeIntro}</p>
      <div className="home-actions">
        <Link className="home-primary" to="/leagues">
          {copy.browseLeagues}
        </Link>
        <Link to="/exhibition">{copy.watchExhibition}</Link>
      </div>
    </PageLayout>
  );
}
