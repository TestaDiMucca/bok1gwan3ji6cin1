import { Eye, Flame, Heart, Snowflake, Sparkles, Zap, Trophy, CloudRain, Meh } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { FieldTooltip, TooltipScope } from '#components/ui/menu-controls';
import type { AdminGameModifiers } from '#models/game-modifiers';
import type { TemporaryModifier } from '#models/differentiation';
import type { BattingSide, GamePitchEvent } from '#models/game-result';
import type { CivicBoostDisplay, ExhibitionSnapshot } from '#models/exhibition';
import { exhibitionCopy as copy } from '#copy/en/exhibition';
import '#styles/game/modifier-badges.css';

const icons = {
  hot: Flame,
  cold: Snowflake,
  aggressive: Zap,
  awareness: Eye,
  award: Trophy,
  indifferent: Meh,
  doldrums: CloudRain,
} as const;

export function GameModifierBadge({
  modifiers,
}: {
  modifiers?: AdminGameModifiers;
  teams?: Pick<ExhibitionSnapshot, 'away' | 'home'>;
}) {
  const game = modifiers?.game;
  if (!game) return null;
  return (
    <TooltipScope>
      <span className="modifier-badges">
        <ModifierBadge icon={Sparkles} label={gameName(game.kind)} text={gameModifierText(game)} />
      </span>
    </TooltipScope>
  );
}

export function PlayerGameModifierBadge({
  game,
  playerId,
}: {
  game?: AdminGameModifiers['game'];
  playerId: string;
}) {
  if (!game || game.targetId !== playerId) return null;
  return <GameModifierBadge modifiers={{ game, players: {}, teams: {} }} />;
}

export function CivicBoostBadge({ boost, inning }: { boost?: CivicBoostDisplay; inning?: number }) {
  if (!boost || inning === undefined) return null;
  const remaining = boost.throughInning - inning + 1;
  if (remaining <= 0) return null;
  return (
    <TooltipScope>
      <span className="modifier-badges">
        <ModifierBadge
          icon={Heart}
          label={copy.civicBoost}
          text={copy.civicBoostDetails(boost.supporter, remaining)}
        />
      </span>
    </TooltipScope>
  );
}

function ModifierBadge({
  icon: Icon,
  label,
  text,
}: {
  icon: LucideIcon;
  label: string;
  text: string;
}) {
  return (
    <FieldTooltip label={label} text={text}>
      <span className="modifier-badge" tabIndex={0} aria-label={label}>
        <Icon size={13} aria-hidden="true" />
      </span>
    </FieldTooltip>
  );
}

export function AdminModifierBadges({
  modifiers,
  level,
  inning = 1,
}: {
  modifiers?: readonly TemporaryModifier[];
  level: 'P' | 'T';
  inning?: number;
}) {
  const active = modifiers?.filter(({ remainingInnings }) => inning - 1 < remainingInnings);
  if (!active?.length) return null;
  return (
    <TooltipScope>
      <span className="modifier-badges" aria-label={copy.activePlayModifiers}>
        {active.map((modifier, index) => (
          <TemporaryModifierBadge
            key={`${modifier.kind}-${index}`}
            modifier={modifier}
            level={level}
            inning={inning}
          />
        ))}
      </span>
    </TooltipScope>
  );
}

function TemporaryModifierBadge({
  modifier,
  level,
  inning,
}: {
  modifier: TemporaryModifier;
  level: 'P' | 'T';
  inning: number;
}) {
  const Icon = icons[modifier.kind];
  const label = copy.playModifierKinds[modifier.kind];
  return (
    <ModifierBadge
      icon={Icon}
      label={label}
      text={copy.playModifierDetails(
        label,
        level,
        formatEffect(modifier.magnitude),
        Math.max(0, modifier.remainingInnings - (inning - 1)).toFixed(1),
      )}
    />
  );
}

export function PlayModifierBadges({
  modifiers,
  play,
  pitcherId,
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
  const subjects = [
    ...active(modifiers.players[play.batterId]).map((modifier) => ({
      modifier,
      level: 'P' as const,
    })),
    ...(pitcherId
      ? active(modifiers.players[pitcherId]).map((modifier) => ({ modifier, level: 'P' as const }))
      : []),
    ...active(modifiers.teams[play.batting]).map((modifier) => ({ modifier, level: 'T' as const })),
    ...active(modifiers.teams[defense]).map((modifier) => ({ modifier, level: 'T' as const })),
  ];
  if (!subjects.length) return null;
  return (
    <TooltipScope>
      <span className="modifier-badges" aria-label={copy.activePlayModifiers}>
        {subjects.map(({ modifier, level }, index) => (
          <TemporaryModifierBadge
            key={`${level}-${modifier.kind}-${index}`}
            modifier={modifier}
            level={level}
            inning={play.inning}
          />
        ))}
      </span>
    </TooltipScope>
  );
}

function gameName(kind: string) {
  return copy.modifierNames[kind as keyof typeof copy.modifierNames] ?? kind;
}

function gameModifierText(game: NonNullable<AdminGameModifiers['game']>) {
  const target = game.targetSide ? ' (T)' : game.targetId ? ' (P)' : '';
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
