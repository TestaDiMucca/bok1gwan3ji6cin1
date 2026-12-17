import { IdentityMark, type ArtworkIdentity } from '#components/portraits/appearance';

export function TeamMark({ team }: { team: ArtworkIdentity }) {
  return <IdentityMark kind="club" identity={team} />;
}
