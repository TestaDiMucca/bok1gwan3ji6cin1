import { PageNavigation } from '#components/layout/page-navigation';
import { cityCopy } from '#copy/en/cities';
import { civicCopy } from '#copy/en/civic';
import { managementCopy } from '#copy/en/management';

export const civicDirectoryPath = '/manage/world/civic';

export function civicFigurePath(id: string) {
  return `${civicDirectoryPath}?figure=${encodeURIComponent(id)}`;
}

export function WorldManagementNavigation({ active }: { active: 'settings' | 'civic' }) {
  return (
    <PageNavigation
      label={managementCopy.world}
      links={[
        {
          id: 'settings',
          label: cityCopy.worldSettings,
          to: '/manage/world',
          active: active === 'settings',
        },
        {
          id: 'civic',
          label: civicCopy.title,
          to: civicDirectoryPath,
          active: active === 'civic',
        },
      ]}
    />
  );
}
