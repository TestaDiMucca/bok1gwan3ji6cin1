import { PageNavigation } from '#components/layout/page-navigation';
import { useEditorSession } from '#components/management/session';
import { managementCopy } from '#copy/en/management';
import { coachCopy } from '#copy/en/coaches';
import { civicCopy } from '#copy/en/civic';
import { governanceCopy } from '#copy/en/governance';

export const civicDirectoryPath = '/manage/characters/civic';

export function civicFigurePath(id: string) {
  return `${civicDirectoryPath}?figure=${encodeURIComponent(id)}`;
}

export function CharacterManagementNavigation({
  active,
}: {
  active: 'players' | 'managers' | 'coaches' | 'civic' | 'presidents' | 'umpires';
}) {
  const { session } = useEditorSession();
  const admin = session?.account.role === 'admin';
  const links = [
    { id: 'players', label: managementCopy.players, to: '/manage/players' },
    ...(admin
      ? [
          { id: 'managers', label: managementCopy.managers, to: '/manage/managers' },
          { id: 'coaches', label: coachCopy.coaches, to: '/manage/coaches' },
          { id: 'umpires', label: 'Umpires', to: '/manage/characters/umpires' },
          { id: 'civic', label: civicCopy.title, to: civicDirectoryPath },
          {
            id: 'presidents',
            label: governanceCopy.presidents,
            to: '/manage/characters/presidents',
          },
        ]
      : []),
  ];
  return (
    <PageNavigation
      label={managementCopy.characters}
      links={links.map((link) => ({ ...link, active: link.id === active }))}
    />
  );
}
