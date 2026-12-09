import { LogoField, suggestedClubColors } from '#components/management/artwork/logo-field';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ClubFields } from '#components/management/club-fields';
import { UniformFields } from '#components/management/artwork/uniform-fields';
import {
  EditPrompt,
  FormPanel,
  ManagementPage,
  ReadStatus,
  SaveStatus,
} from '#components/management/forms';
import { managementCopy as copy } from '#copy/en/management';
import { useManagementRead, useManagementWrite, useUnsavedEdits } from '#hooks/use-management';
import { PlayerStatSummary } from '#components/management/player/player-stat-summary';
import type { PlayerSeasonStats } from '#models/league/league-stats';
import type { ManagedPlayer, ManagedTeam, WorldCity } from '#models/management';

type TeamEditorData = {
  team: ManagedTeam;
  players: ManagedPlayer[];
  stats: PlayerSeasonStats[];
  draftRevision: number;
  draftCity?: string;
  draftDivision?: string;
  draftDivisions: { id: string; name: string }[];
  cities: WorldCity[];
};

export function ManageTeamPage() {
  const { id } = useParams();
  const read = useManagementRead<TeamEditorData>(`/api/manage/teams/${id}`);
  const changes = useUnsavedEdits();
  const data = read.data;
  const trail = [
    { href: '/manage/leagues', label: copy.leagues },
    ...(data
      ? [{ href: `/manage/leagues/${data.team.leagueId}`, label: copy.leagueSettings }]
      : []),
  ];
  return (
    <ManagementPage title={data?.team.name ?? copy.clubs} trail={trail}>
      <EditPrompt blocker={changes.blocker} />
      {data ? (
        <>
          <TeamIdentity
            key={`club-${data.team.id}-${data.team.revision}`}
            data={data}
            refresh={read.refresh}
            changed={(dirty) => changes.mark('club', dirty)}
          />
          <RosterForm
            key={`roster-${data.team.id}-${data.team.revision}`}
            data={data}
            refresh={read.refresh}
            changed={(dirty) => changes.mark('roster', dirty)}
          />
          <section className="league-panel management-panel">
            <h2>{copy.players}</h2>
            <ul className="management-list">
              {data.players.map((player) => (
                <li key={player.id}>
                  <Link to={`/manage/teams/${data.team.id}/players/${player.id}`}>
                    {String(player.profile.name)}
                  </Link>{' '}
                  <span className="management-subtext">
                    {player.retired ? copy.retired : String(player.profile.position ?? 'P')}
                  </span>
                  <PlayerStatSummary
                    role={player.role}
                    season={data.stats.find(({ id }) => id === player.id)}
                  />
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : (
        <ReadStatus error={read.error} retry={read.refresh} />
      )}
    </ManagementPage>
  );
}

function TeamIdentity({
  data,
  changed,
  refresh,
}: {
  data: TeamEditorData;
  changed: (dirty: boolean) => void;
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const navigate = useNavigate();
  const { team, draftRevision, draftCity, draftDivision, draftDivisions, cities } = data;
  const [logoId, setLogoId] = useState(team.logoId);
  const [uploading, setUploading] = useState(false);
  const [colors, setColors] = useState({
    primaryColor: team.primaryColor,
    secondaryColor: team.secondaryColor,
  });
  async function submit(fields: FormData) {
    const result = await form.write(`/api/manage/teams/${team.id}`, 'PUT', {
      ...Object.fromEntries(fields),
      logoId,
      draftRevision,
      revision: team.revision,
    });
    if (result.ok) {
      changed(false);
      refresh();
    }
  }
  async function archive() {
    if (!window.confirm(copy.confirmRemove)) return;
    const result = await form.write(`/api/manage/teams/${team.id}`, 'DELETE', {
      revision: draftRevision,
    });
    if (result.ok) void navigate(`/manage/leagues/${team.leagueId}`);
  }
  return (
    <FormPanel
      title={copy.clubSettings}
      note={`${copy.publishedBranding} ${copy.nextSeason}`}
      change={() => changed(true)}
      submit={(fields) => void submit(fields)}
      pending={form.pending || uploading}
      status={<SaveStatus {...form} />}
    >
      <ClubFields
        club={team}
        cities={cities}
        city={draftCity}
        colors={colors}
        changeColors={setColors}
        division={
          draftDivision && (
            <label>
              {copy.division}
              <select name="divisionId" defaultValue={draftDivision}>
                {draftDivisions.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )
        }
      />
      <UniformFields uniform={team} colors={colors} />
      <LogoField
        kind="club"
        identity={{ logoId, ...colors }}
        busy={setUploading}
        change={(artwork) => {
          setLogoId(artwork?.id ?? null);
          if (artwork) setColors(suggestedClubColors(artwork.colors));
          changed(true);
        }}
      />
      <button type="button" onClick={() => void archive()}>
        {copy.archiveClub}
      </button>
    </FormPanel>
  );
}

function RosterForm({
  data,
  changed,
  refresh,
}: {
  data: TeamEditorData;
  changed: (dirty: boolean) => void;
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const batters = data.players.filter(({ role, retired }) => role === 'batter' && !retired);
  const pitchers = data.players.filter(({ role, retired }) => role === 'pitcher' && !retired);
  async function submit(fields: FormData) {
    const slots = (prefix: string, length: number) =>
      Array.from({ length }, (_, index) => fields.get(`${prefix}${index}`));
    const result = await form.write(`/api/manage/teams/${data.team.id}/roster`, 'PUT', {
      revision: data.team.revision,
      lineup: slots('b', 9),
      rotation: slots('p', 5),
    });
    if (result.ok) {
      changed(false);
      refresh();
    }
  }
  return (
    <FormPanel
      title={copy.roster}
      note={copy.rosterTiming}
      submit={(fields) => void submit(fields)}
      change={() => changed(true)}
      pending={form.pending}
      status={<SaveStatus {...form} />}
    >
      <RosterSlots
        title={copy.battingOrder}
        prefix="b"
        players={batters}
        stats={data.stats}
        length={9}
      />
      <RosterSlots
        title={copy.rotation}
        prefix="p"
        players={pitchers}
        stats={data.stats}
        length={5}
      />
    </FormPanel>
  );
}

function RosterSlots({
  title,
  prefix,
  players,
  stats,
  length,
}: {
  title: string;
  prefix: string;
  players: ManagedPlayer[];
  stats: PlayerSeasonStats[];
  length: number;
}) {
  const [ids, setIds] = useState(players.map(({ id }) => id));
  function select(index: number, selected: string) {
    const next = [...ids];
    const previous = ids.indexOf(selected);
    next[previous] = ids[index];
    next[index] = selected;
    setIds(next);
  }
  return (
    <fieldset>
      <legend>{title}</legend>
      <ol className="management-list management-roster-list">
        {ids.slice(0, length).map((id, index) => (
          <li key={index}>
            <label>
              {copy.slot(title, index + 1)}
              <select
                name={`${prefix}${index}`}
                value={id}
                onChange={(event) => select(index, event.target.value)}
              >
                {players.map(({ id, profile }) => (
                  <option value={id} key={id}>
                    {String(profile.name)} · {String(profile.position ?? 'P')}
                  </option>
                ))}
              </select>
            </label>
            <PlayerStatSummary
              role={players.find((player) => player.id === id)?.role}
              season={stats.find((stat) => stat.id === id)}
            />
          </li>
        ))}
      </ol>
    </fieldset>
  );
}
