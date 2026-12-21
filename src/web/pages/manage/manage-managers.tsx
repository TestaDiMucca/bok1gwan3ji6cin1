import { CharacterManagementNavigation } from '#components/management/character-navigation';
import { Link } from 'react-router';
import { ManagementPage, ReadStatus } from '#components/management/forms';
import { CreateManager } from '#components/management/managers/create-manager';
import { managerCopy as copy } from '#copy/en/manager';
import { useManagementRead } from '#hooks/use-management';
import { ManagerQuirkBadges } from '#components/management/list-indicators';
import type { ManagerQuirk } from '#models/manager-quirks';

interface Directory {
  managers: { id: string; name: string; club: string | null; quirks: readonly ManagerQuirk[] }[];
}
export function ManageManagersPage() {
  const read = useManagementRead<Directory>('/api/manage/managers');
  return (
    <ManagementPage title={copy.directory}>
      <CharacterManagementNavigation active="managers" />
      <CreateManager refresh={read.refresh} />
      {read.data ? (
        <section className="league-panel">
          <h2>{copy.directory}</h2>
          <ul className="management-list">
            {read.data.managers.map(({ id, name, club, quirks }) => (
              <li key={id} className="management-entity-row">
                <Link to={`/manage/managers/${encodeURIComponent(id)}`}>{name}</Link>
                <span className="management-subtext">{club ?? copy.unassigned}</span>
                <ManagerQuirkBadges quirks={quirks} />
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <ReadStatus error={read.error} retry={read.refresh} />
      )}
    </ManagementPage>
  );
}
