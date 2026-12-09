import { useParams } from 'react-router';
import { EditorSection } from '#components/management/editors/editor-section';
import { PlayerForm, type PlayerEditorData } from '#components/management/player/player-editor';
import { ManagementPage, ReadStatus } from '#components/management/forms';
import { PortraitAppearance } from '#components/portraits/appearance';
import type { PlayerArtwork } from '#models/artwork';
import { managementCopy as copy } from '#copy/en/management';
import { editorCopy } from '#copy/en/editors';
import { useManagementRead } from '#hooks/use-management';

export function ManagePlayerPage() {
  const { id, player } = useParams();
  const path = id ? `/api/manage/teams/${id}/players/${player}` : `/api/manage/players/${player}`;
  const read = useManagementRead<PlayerEditorData>(path, true);
  const data = read.data;
  const trail = data?.team
    ? [
        { href: '/manage/leagues', label: copy.leagues },
        { href: `/manage/teams/${data.team.id}`, label: data.team.name },
      ]
    : [{ href: '/manage/players', label: copy.players }];
  return (
    <ManagementPage title={data ? String(data.player.profile.name) : copy.players} trail={trail}>
      {data && (
        <EditorSection
          title={editorCopy.playerDetails}
          disabled={read.refreshing || Boolean(read.error)}
          summary={
            <>
              <PortraitAppearance
                player={{ artwork: data.player.profile.portrait as PlayerArtwork | undefined }}
                identity={data.team}
                label={String(data.player.profile.name)}
              />
              <dl>
                {[
                  ['position', copy.position],
                  ['age', copy.age],
                  ['bats', copy.bats],
                  ['throws', copy.throws],
                ].map(([key, label]) => (
                  <div key={key}>
                    <dt>{label}</dt>
                    <dd>{String(data.player.profile[key] ?? (key === 'position' ? 'P' : '—'))}</dd>
                  </div>
                ))}
              </dl>
              {data.player.retired && <p>{copy.retired}</p>}
            </>
          }
        >
          <PlayerForm key={data.player.revision} path={path} {...data} refresh={read.refresh} />
        </EditorSection>
      )}
      {(!data || read.error) && <ReadStatus error={read.error} retry={read.refresh} />}
    </ManagementPage>
  );
}
