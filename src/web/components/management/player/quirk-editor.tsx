import { MultiSelectDropdown } from '#components/ui/menu-controls';
import { quirkCopy as copy } from '#copy/en/quirks';
import type { PlayerQuirk, PlayerQuirkKey } from '#models/differentiation';
import { playerQuirkCatalog } from '#models/player-quirks';

export function QuirkEditor({
  role,
  twoWay,
  quirks,
  change,
}: {
  role: 'batter' | 'pitcher';
  twoWay: boolean;
  quirks: readonly PlayerQuirk[];
  change: (quirks: PlayerQuirk[]) => void;
}) {
  const choices = playerQuirkCatalog.filter((item) => !item.role || item.role === role);
  const selected = quirks.map(({ key }) => key);
  return (
    <fieldset className="management-fields">
      <legend>{copy.label}</legend>
      <div className="management-dropdown-field">
        <MultiSelectDropdown
          label={copy.label}
          summary={copy.selected(selected.length)}
          name="quirkKeys"
          options={choices.map(({ key }) => key)}
          selected={selected}
          optionLabel={(key) => copy.player[key as PlayerQuirkKey]}
          optionHelp={(key) => copy.descriptions[key as PlayerQuirkKey]}
          disabledOption={(key) =>
            !selected.includes(key as PlayerQuirkKey) &&
            ((key === 'fullTwp' && !twoWay) ||
              choices.some(
                (item) =>
                  item.key === key &&
                  item.conflict &&
                  choices.some(
                    (other) => other.conflict === item.conflict && selected.includes(other.key),
                  ),
              ))
          }
          change={(keys) =>
            change(
              keys.map(
                (key) =>
                  quirks.find((item) => item.key === key) ?? {
                    key: key as PlayerQuirkKey,
                    strength: key === 'loveForTheGame' ? 0 : 1,
                  },
              ),
            )
          }
        />
      </div>
    </fieldset>
  );
}
