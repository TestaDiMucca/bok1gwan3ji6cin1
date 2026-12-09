import { leagueCopy as copy } from '#copy/en/league';

export function ReadError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="league-panel league-empty">
      <p role="alert">{message}</p>
      <button type="button" className="league-action" onClick={retry}>
        {copy.retry}
      </button>
    </div>
  );
}
