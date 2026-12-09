import { Sprout } from 'lucide-react';
import { ScrubCountdown } from '#components/league/scrub-countdown';
import { Link } from 'react-router';
import { scrubCopy as copy } from '#copy/en/scrub';
import { useEditorSession } from '#components/management/session';

/** A permanent service entry, independent of ordinary league records and enabled state. */
export function ScrubEntry({ management = false }: { management?: boolean }) {
  const { session } = useEditorSession();
  return (
    <li className={management ? undefined : 'league-panel league-directory-card'}>
      <h2 className="portrait-identity">
        <Sprout className="portrait-sample-mark" size={28} aria-hidden="true" />
        <Link to={management && session?.account.role === 'admin' ? '/manage/scrub' : '/scrub'}>
          {copy.title}
        </Link>
      </h2>
      {!management && <ScrubCountdown />}
    </li>
  );
}
