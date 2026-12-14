import { Eye, Flame, Snowflake, Sparkles, Zap } from 'lucide-react';
import { FieldTooltip, TooltipScope } from '#components/ui/menu-controls';
import type { AdminGameModifiers } from '#models/game-modifiers';
import type { BattingSide, GamePitchEvent } from '#models/game-result';
import type { ExhibitionSnapshot } from '#models/exhibition';
import { gamePlayers } from '#helpers/game-players';
import { exhibitionCopy as copy } from '#copy/en/exhibition';
import '#styles/game/modifier-badges.css';

const icons = {
  hot: Flame,
  cold: Snowflake,
  aggressive: Zap,
  awareness: Eye,
} as const;

export function GameModifierBadge({
  modifiers,
  teams,
}: {
  modifiers?: AdminGameModifiers;
  teams?: Pick<ExhibitionSnapshot, 'away' | 'home'>;
}) {
  const game = modifiers?.game;
  if (!game) return null;
  return (
    <TooltipScope>
      <span className="modifier-badges">
        <FieldTooltip label={copy.gameModifierBadge} text={gameModifierText(game, teams)}>
          <span
            className="modifier-badge"
            tabIndex={0}
            aria-label={`${copy.gameModifierBadge}: ${gameName(game.kind)}`}
          >
            <Sparkles size={14} aria-hidden="true" />
          </span>
        </FieldTooltip>
      </span>
    </TooltipScope>
  );
}

export function PlayModifierBadges({
  modifiers,
  play,
  pitcherId,
  teams,
}: {
  modifiers?: AdminGameModifiers;
  play: Pick<GamePitchEvent, 'batterId' | 'batting' | 'inning'>;
  pitcherId?: string | null;
  teams: Pick<ExhibitionSnapshot, 'away' | 'home'>;
}) {
  if (!modifiers) return null;
  const active = (items: AdminGameModifiers['players'][string] | undefined) =>
    (items ?? []).filter(({ remainingInnings }) => play.inning - 1 < remainingInnings);
  const defense: BattingSide = play.batting === 'away' ? 'home' : 'away';
  const names = new Map(
    [...gamePlayers(teams.away), ...gamePlayers(teams.home)].map(({ id, name }) => [id, name]),
  );
  const subjects = [
    ...active(modifiers.players[play.batterId]).map((modifier) => ({
      modifier,
      subject: `${names.get(play.batterId) ?? play.batterId} · ${teams[play.batting].name}`,
    })),
    ...(pitcherId
      ? active(modifiers.players[pitcherId]).map((modifier) => ({
          modifier,
          subject: `${names.get(pitcherId) ?? pitcherId} · ${teams[defense].name}`,
        }))
      : []),
    ...active(modifiers.teams[play.batting]).map((modifier) => ({
      modifier,
      subject: teams[play.batting].name,
    })),
    ...active(modifiers.teams[defense]).map((modifier) => ({
      modifier,
      subject: teams[defense].name,
    })),
  ];
  if (!subjects.length) return null;
  return (
    <TooltipScope>
      <span className="modifier-badges" aria-label={copy.activePlayModifiers}>
        {subjects.map(({ modifier, subject }, index) => {
          const Icon = icons[modifier.kind];
          const label = copy.playModifierKinds[modifier.kind];
          return (
            <FieldTooltip
              key={`${subject}-${modifier.kind}-${index}`}
              label={label}
              text={copy.playModifierDetails(
                label,
                subject,
                formatEffect(modifier.magnitude),
                Math.max(0, modifier.remainingInnings - (play.inning - 1)),
              )}
            >
              <span className="modifier-badge" tabIndex={0} aria-label={label}>
                <Icon size={13} aria-hidden="true" />
              </span>
            </FieldTooltip>
          );
        })}
      </span>
    </TooltipScope>
  );
}

function gameName(kind: string) {
  return copy.modifierNames[kind as keyof typeof copy.modifierNames] ?? kind;
}

function gameModifierText(
  game: NonNullable<AdminGameModifiers['game']>,
  teams?: Pick<ExhibitionSnapshot, 'away' | 'home'>,
) {
  const allPlayers = teams
    ? new Map(
        [...gamePlayers(teams.away), ...gamePlayers(teams.home)].map(({ id, name }) => [id, name]),
      )
    : undefined;
  const targetPlayer = game.targetId
    ? (allPlayers?.get(game.targetId) ?? game.targetId)
    : undefined;
  const target = game.targetSide
    ? ` · ${game.targetSide === 'away' ? (teams?.away.name ?? copy.sides.away) : (teams?.home.name ?? copy.sides.home)}`
    : targetPlayer
      ? ` · ${targetPlayer}`
      : '';
  const effects = Object.entries(game.effects)
    .map(([key, value]) => {
      const label = copy.modifierEffects[key as keyof typeof copy.modifierEffects];
      const display =
        key.endsWith('Scale') || key === 'airCarry'
          ? `${Math.round(value * 100)}% of normal`
          : `${value > 0 ? '+' : ''}${value.toFixed(2)}`;
      return `${label} ${display}`;
    })
    .join(', ');
  return copy.gameModifierDetails(gameName(game.kind), target, effects);
}

function formatEffect(value: number) {
  return `${value > 0 ? '+' : ''}${Math.round(value * 100)}%`;
}
