import { useState } from 'react';
import { Link } from 'react-router';
import { RichTooltip } from '#components/ui/menu-controls';
import { playerCopy as copy } from '#copy/en/players';
import type { PlayerCardData } from '#models/player-directory';
import { usePlayerPreview } from '#hooks/use-player-preview';
import { PlayerCard } from './player-card.tsx';
import { displayPositions } from './position-display.tsx';
import { PlayerAwardBadge } from '#components/league/award-history';
import {
  AdminModifierBadges,
  PlayerGameModifierBadge,
} from '#components/exhibition/modifier-badges';
import type { AdminGameModifiers } from '#models/game-modifiers';
import { useEditorSession } from '#components/management/session';
import type { TemporaryModifier } from '#models/differentiation';
import { useCallback } from 'react';
import { readPlayerModifiers } from '#api/players';
import { usePollingRead } from '#hooks/use-polling-read';
import { playerDisplayName } from '#helpers/player-display-name';

export function PlayerPreview({
  player,
  href,
  modifiers,
  gameModifier,
  teamModifiers,
  inning,
  showNickname = true,
}: {
  player: PlayerCardData;
  href?: string;
  modifiers?: readonly TemporaryModifier[];
  gameModifier?: AdminGameModifiers['game'];
  teamModifiers?: readonly TemporaryModifier[];
  inning?: number;
  showNickname?: boolean;
}) {
  const { session } = useEditorSession();
  const admin =
    session?.account.role === 'admin' && !session.account.mustChange && session.canEditWorld;
  const [open, setOpen] = useState(false);
  const current = usePlayerPreview(player.id, open);
  // Use natural positions while keeping the game's credited club and portrait.
  const card = {
    ...player,
    positions: current?.positions ?? player.positions,
    team: player.team && {
      ...player.team,
      league:
        current?.team?.league?.id === player.team.leagueId ? current?.team?.league : undefined,
    },
  };
  const displayName = showNickname ? playerDisplayName(player) : player.name;
  return (
    <>
      <RichTooltip
        label={copy.preview(
          player.name,
          player.team?.name ?? copy.unsigned,
          displayPositions(card.positions).join(' / '),
        )}
        onOpenChange={setOpen}
        content={
          <PlayerCard
            player={card}
            modifierBadges={
              admin && (
                <>
                  {modifiers ? (
                    <AdminModifierBadges modifiers={modifiers} level="P" inning={inning} />
                  ) : (
                    <PreviewModifierBadges id={player.id} />
                  )}
                  <PlayerGameModifierBadge game={gameModifier} playerId={player.id} />
                  <AdminModifierBadges modifiers={teamModifiers} level="T" inning={inning} />
                </>
              )
            }
          />
        }
      >
        {href ? (
          <Link to={href}>{displayName}</Link>
        ) : (
          <span tabIndex={0} className="player-preview-name">
            {displayName}
          </span>
        )}
      </RichTooltip>
      <PlayerAwardBadge id={player.id} />
    </>
  );
}

function PreviewModifierBadges({ id }: { id: string }) {
  const read = useCallback((signal: AbortSignal) => readPlayerModifiers(id, signal), [id]);
  const { result } = usePollingRead(read, 30000, true);
  return result.status === 'ready' ? (
    <AdminModifierBadges modifiers={result.value ?? undefined} level="P" />
  ) : null;
}
