import { useParams } from 'react-router';
import { ManagementPage, ReadStatus } from '#components/management/forms';
import { ParkEditor } from '#components/cities/parks/manager';
import { useManagementRead } from '#hooks/use-management';
import { cityCopy } from '#copy/en/cities';
import { parkCopy } from '#copy/en/parks';
import type { WorldCity } from '#models/management';
import type { WorldPark } from '#models/park';

type CityTeam = {
  id: string;
  name: string;
  parkId: string | null;
  revision: number;
  logoId: string | null;
  primaryColor: string;
  secondaryColor: string;
};

export function ManageParkPage() {
  const { id = '', parkId = '' } = useParams();
  const read = useManagementRead<{ city: WorldCity; parks: WorldPark[]; teams: CityTeam[] }>(
    '/api/manage/world/cities/' + encodeURIComponent(id),
  );
  const park = read.data?.parks.find((item) => item.id === parkId);
  return (
    <ManagementPage
      title={park?.name ?? parkCopy.title}
      trail={[
        { href: '/manage/world', label: cityCopy.world },
        {
          href: '/manage/world/cities/' + encodeURIComponent(id),
          label: read.data?.city.name ?? cityCopy.title,
        },
      ]}
    >
      {read.data ? (
        park ? (
          <ParkEditor
            key={park.id + ':' + park.revision}
            city={read.data.city}
            park={park}
            teams={read.data.teams}
            refresh={read.refresh}
          />
        ) : (
          <p>{parkCopy.missing}</p>
        )
      ) : (
        <ReadStatus error={read.error} retry={read.refresh} />
      )}
    </ManagementPage>
  );
}
