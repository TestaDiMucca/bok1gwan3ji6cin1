import type { ExhibitionTeam, LineupPlayer, Player } from '#models/exhibition';
import { neutralPortrait } from '#data/portraits/catalog';
import { artworkUrl } from '#components/portraits/appearance';
import { DeferredPortrait as PlayerPortrait } from '#components/portraits/deferred-portrait';
import { portraitViewBox } from '../../../assets/portraits/svg-piece.ts';

export interface FieldPerson {
  readonly player: Player & Partial<Pick<LineupPlayer, 'bats' | 'position'>>;
  readonly team: ExhibitionTeam;
}

export function OffensivePortrait({ person }: { person: FieldPerson }) {
  return (
    <>
      <FieldPortrait person={person} />
      <text className="portrait-position" y="17">
        {person.player.position ?? 'P'}
      </text>
    </>
  );
}

export function FieldPortrait({ person }: { person: FieldPerson }) {
  const { player, team } = person;
  const artwork = player.portrait ?? { recipe: neutralPortrait };
  const recipe = {
    ...artwork.recipe,
    cap: team.portraitCaps === false ? ('none' as const) : (team.capStyle ?? '1'),
    jersey: team.jerseyStyle ?? artwork.recipe.jersey,
  };
  return (
    <svg
      className="field-mini-portrait"
      x="-15"
      y="-23"
      width="30"
      height="34"
      viewBox={portraitViewBox}
      aria-hidden="true"
    >
      <PlayerPortrait
        recipe={recipe}
        ageLines={undefined}
        colors={
          team.primaryColor && team.secondaryColor
            ? { primary: team.primaryColor, secondary: team.secondaryColor }
            : undefined
        }
      />
      {artwork.customId && (
        <image href={artworkUrl(artwork.customId, team)} width="112" height="128" />
      )}
    </svg>
  );
}
