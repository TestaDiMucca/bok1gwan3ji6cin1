import { worldApiPath } from '#api/world-scope';
import { neutralPortrait, type PortraitColors } from '#data/portraits/catalog';
import type { Player } from '#models/exhibition';
import type { ClubUniform, PlayerAppearance } from '#models/artwork';
import { createContext, lazy, Suspense, useContext } from 'react';
import { SampleMark } from './sample-mark.tsx';

const PlayerPortrait = lazy(() =>
  import('./player-portrait.tsx').then((module) => ({ default: module.PlayerPortrait })),
);
export const JerseyColorContext = createContext<string | undefined>(undefined);

const placeholder = <svg className="player-portrait" width="112" height="128" aria-hidden="true" />;

export interface ArtworkIdentity extends ClubUniform {
  readonly letterName?: string;
  readonly primaryColor?: string;
  readonly secondaryColor?: string;
  readonly portraitCaps?: boolean;
  readonly logoId?: string | null;
  readonly accent?: string;
  readonly color?: string;
}

export function artworkUrl(
  id: string,
  { primaryColor, secondaryColor, portraitCaps, capStyle }: ArtworkIdentity = {},
  jerseyColor?: string,
) {
  const query = new URLSearchParams();
  if (primaryColor) query.set('primary', primaryColor.slice(1));
  if (secondaryColor) query.set('secondary', secondaryColor.slice(1));
  if (jerseyColor) query.set('jersey', jerseyColor.slice(1));
  if (portraitCaps === false) query.set('cap', 'off');
  else if (capStyle === '2') query.set('cap', 'contrast');
  return worldApiPath(`/api/artwork/${encodeURIComponent(id)}${query.size ? `?${query}` : ''}`);
}

export function playerProportions(height = 183, weight = 86) {
  const vertical = Math.max(0.98, Math.min(1.06, 1 + (height - 183) * 0.002));
  const widthLimit = 1.035 + Math.max(0, vertical - 1) * 1.4;
  const width = Math.max(
    1,
    Math.min(widthLimit, 1 + (weight - 86 - (height - 183) * 0.45) * 0.004),
  );
  return { width, height: vertical };
}

export function PortraitAppearance({
  player,
  identity = {},
  label,
}: {
  player: PlayerAppearance;
  identity?: ArtworkIdentity;
  label?: string;
}) {
  const { artwork, height, weight, ageLines } = player;
  const jerseyColor = useContext(JerseyColorContext);
  if (artwork?.customId)
    return (
      <img
        className="player-portrait custom-player-portrait"
        width="112"
        height="128"
        alt={label ?? ''}
        src={artworkUrl(artwork.customId, identity, jerseyColor)}
      />
    );
  const base = artwork?.recipe ?? neutralPortrait;
  const recipe = {
    ...base,
    cap: identity.portraitCaps === false ? 'none' : (identity.capStyle ?? '1'),
    jersey: identity.jerseyStyle ?? base.jersey,
  };
  const colors: PortraitColors | undefined =
    identity.primaryColor && identity.secondaryColor
      ? { primary: identity.primaryColor, secondary: identity.secondaryColor }
      : undefined;
  return (
    <Suspense fallback={placeholder}>
      <PlayerPortrait
        recipe={recipe}
        ageLines={ageLines}
        colors={colors}
        jerseyColor={jerseyColor}
        proportions={playerProportions(height, weight)}
        label={label}
      />
    </Suspense>
  );
}

export function PlayerThumbnail({
  player,
  identity,
}: {
  player: Pick<Player, 'portrait' | 'height' | 'weight'>;
  identity?: ArtworkIdentity;
}) {
  return (
    <PortraitAppearance
      player={{ artwork: player.portrait, height: player.height, weight: player.weight }}
      identity={identity}
    />
  );
}

export function IdentityMark({
  kind,
  identity = {},
}: {
  kind: 'club' | 'league';
  identity?: ArtworkIdentity;
}) {
  const primaryColor =
    identity.primaryColor ??
    (kind === 'league'
      ? (identity.color ?? (identity.accent === 'coast' ? '#285d83' : '#295444'))
      : undefined);
  if (identity.logoId)
    return (
      <img
        className="portrait-sample-mark"
        src={artworkUrl(
          identity.logoId,
          kind === 'league' ? {} : { primaryColor, secondaryColor: identity.secondaryColor },
        )}
        alt=""
        width="28"
        height="28"
      />
    );
  return (
    <SampleMark
      kind={kind}
      color={primaryColor ?? 'var(--muted-foreground)'}
      secondaryColor={identity.secondaryColor}
      letterName={identity.letterName}
    />
  );
}
