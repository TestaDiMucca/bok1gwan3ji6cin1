import { leagueCopy as copy } from '#copy/en/league';
import { managementCopy } from '#copy/en/management';
import '#styles/controls/polling-notice.css';
import { useSiteConnection } from '#hooks/use-site-connection';

export function PollingNotice({
  stale,
  lastUpdated,
  retry,
  global = false,
}: {
  stale?: boolean;
  lastUpdated?: number;
  retry: () => void;
  global?: boolean;
}) {
  const connection = useSiteConnection();
  if (!stale || (!global && connection?.stale)) return null;
  return (
    <div className="polling-notice" role="status">
      <span>{copy.staleRead}</span>{' '}
      {lastUpdated !== undefined && (
        <span>
          {copy.lastUpdated}{' '}
          <time dateTime={new Date(lastUpdated).toISOString()}>
            {new Date(lastUpdated).toLocaleTimeString()}
          </time>{' '}
        </span>
      )}
      <button type="button" onClick={retry}>
        {managementCopy.retry}
      </button>
    </div>
  );
}
