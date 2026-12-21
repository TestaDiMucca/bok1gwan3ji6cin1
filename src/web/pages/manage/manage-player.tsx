import { CharacterManagementNavigation } from '#components/management/character-navigation';
import { useParams } from 'react-router';
import { PlayerQuirks, ScoutingReport } from '#components/league/player/player-profile';
import type { PlayerTraits } from '#models/player-profile';
import type { PlayerQuirk } from '#models/differentiation';
import { playerDisplayName } from '#helpers/player-display-name';
import { useEffect } from 'react';
import { EditorSection } from '#components/management/editors/editor-section';
import {
  PlayerForm,
  PlayerGeneral,
  type PlayerEditorData,
} from '#components/management/player/player-editor';
import { ManagementPage, ReadStatus } from '#components/management/forms';
import { PortraitAppearance } from '#components/portraits/appearance';
import type { PlayerArtwork } from '#models/artwork';
import { managementCopy as copy } from '#copy/en/management';
import { editorCopy } from '#copy/en/editors';
import { useManagementRead } from '#hooks/use-management';
import { useEditorSession } from '#components/management/session';
import { TimeEditor } from '#components/management/player/time-editor';
import { DisciplineHistory } from '#components/league/discipline-history';

export function ManagePlayerPage() {
  const { id, player } = useParams();
  const path = id ? `/api/manage/teams/${id}/players/${player}` : `/api/manage/players/${player}`;
  const read = useManagementRead<PlayerEditorData>(path, true);
  const data = read.data;
  const { session } = useEditorSession();
  const refresh = read.refresh;
  useEffect(() => {
    if (!data?.player.retirementPending) return;
    const timer = window.setInterval(refresh, 5000);
    return () => window.clearInterval(timer);
  }, [data?.player.retirementPending, refresh]);
  const trail = data?.team
    ? [
        { href: '/manage/leagues', label: copy.leagues },
        { href: `/manage/teams/${data.team.id}`, label: data.team.name },
      ]
    : [{ href: '/manage/players', label: copy.players }];
  return (
    <ManagementPage
      title={
        data
          ? playerDisplayName({
              name: String(data.player.profile.name),
              firstName: data.player.profile.firstName as string | undefined,
              lastName: data.player.profile.lastName as string | undefined,
              nickname: data.player.profile.nickname as string | undefined,
            })
          : copy.players
      }
      trail={trail}
    >
      {!id && <CharacterManagementNavigation active="players" />}
      {data && (
        <>
          <PlayerGeneral
            key={`general-${data.player.revision}`}
            path={path}
            player={data.player}
            team={data.team}
            refresh={read.refresh}
          />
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
                      <dd>
                        {String(data.player.profile[key] ?? (key === 'position' ? 'P' : '—'))}
                      </dd>
                    </div>
                  ))}
                </dl>
                {data.player.retired && <p>{copy.retired}</p>}
              </>
            }
          >
            <PlayerForm
              key={`identity-${data.player.revision}`}
              section="identity"
              path={path}
              {...data}
              refresh={read.refresh}
            />
          </EditorSection>
          {!data.player.retired && (
            <EditorSection
              title={editorCopy.ratings}
              summary={
                <>
                  <ScoutingReport
                    traits={data.player.profile.traits as PlayerTraits | undefined}
                    showPerformance={false}
                  />
                  <PlayerQuirks quirks={data.player.profile.quirks as PlayerQuirk[] | undefined} />
                </>
              }
              disabled={read.refreshing || Boolean(read.error)}
              iconOnly
              actions={
                <PlayerGeneral
                  path={path}
                  player={data.player}
                  team={data.team}
                  refresh={read.refresh}
                  abilitiesOnly
                />
              }
            >
              <PlayerForm
                key={`skills-${data.player.revision}`}
                section="skills"
                path={path}
                {...data}
                refresh={read.refresh}
              />
            </EditorSection>
          )}
          {session?.account.role === 'admin' && !session.account.mustChange && (
            <TimeEditor key={data.player.id} id={data.player.id} />
          )}
          <DisciplineHistory entries={data.player.disciplineHistory} management />
        </>
      )}
      {(!data || read.error) && <ReadStatus error={read.error} retry={read.refresh} />}
    </ManagementPage>
  );
}
