import { Link } from 'react-router';
import { readScenarios } from '#api/exhibition';
import { ReadError } from '#components/league/read-error';
import { Breadcrumb } from '#components/navigation/breadcrumb';
import { exhibitionCopy as copy } from '#copy/en/exhibition';
import { usePollingRead } from '#hooks/use-polling-read';
import '#styles/league.css';

export function ExhibitionScenariosPage() {
  const { result, retry } = usePollingRead(readScenarios, 5000);
  return (
    <main className="league-page" id="main-content" tabIndex={-1}>
      <header className="league-heading">
        <Breadcrumb
          links={[{ href: '/exhibition', label: copy.title }]}
          current={copy.playScenarios}
        />
        <h1>{copy.playScenarios}</h1>
      </header>
      {result.status === 'loading' && <p role="status">{copy.loadingScenarios}</p>}
      {result.status === 'error' && <ReadError message={copy.scenariosError} retry={retry} />}
      {result.status === 'ready' && (
        <ul className="league-list league-division-grid">
          {result.value?.map(({ id, label }) => (
            <li key={id} className="league-panel league-division-link">
              <Link to={`/exhibition/scenarios/${encodeURIComponent(id)}`}>{label}</Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
