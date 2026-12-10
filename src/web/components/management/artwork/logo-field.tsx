import { artworkCopy as copy } from '#copy/en/artwork';
import type { UploadedArtwork } from '#models/artwork';
import { IdentityMark, type ArtworkIdentity } from '#components/portraits/appearance';
import { ArtworkPicker } from './artwork-picker.tsx';
export { suggestedClubColors } from './logo-colors.ts';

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
