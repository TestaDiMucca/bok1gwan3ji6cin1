import { artworkCopy as copy } from '#copy/en/artwork';
import type { UploadedArtwork } from '#models/artwork';
import { IdentityMark, type ArtworkIdentity } from '#components/portraits/appearance';
import { ArtworkPicker } from './artwork-picker.tsx';

export function LogoField({
  kind,
  identity,
  change,
  busy,
}: {
  kind: 'club' | 'league';
  identity: ArtworkIdentity;
  change: (logo: UploadedArtwork | null) => void;
  busy: (value: boolean) => void;
}) {
  return (
    <fieldset className="management-wide portrait-editor-logo">
      <legend>{kind === 'club' ? copy.clubLogo : copy.leagueLogo}</legend>
      <IdentityMark kind={kind} identity={identity} />
      <ArtworkPicker kind="logo" current={identity.logoId} change={change} busy={busy} />
    </fieldset>
  );
}

export function suggestedClubColors(colors: readonly string[]) {
  const [primaryColor = '#000000', secondary] = colors;
  const channels = primaryColor
    .slice(1)
    .match(/../g)
    ?.map((part) => Number.parseInt(part, 16)) ?? [0, 0, 0];
  const brightness = channels[0] * 0.299 + channels[1] * 0.587 + channels[2] * 0.114;
  return { primaryColor, secondaryColor: secondary ?? (brightness > 128 ? '#000000' : '#ffffff') };
}
