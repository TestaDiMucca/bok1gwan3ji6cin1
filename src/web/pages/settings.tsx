import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronDown } from 'lucide-react';
import { PageHeader, PageLayout } from '#components/layout/page';
import { settingsCopy as copy } from '#copy/en/settings';
import { themePalettes, useTheme } from '#hooks/use-theme';
import '#styles/settings.css';

export function SettingsPage() {
  const { theme, setTheme, mode, setMode, fieldPlayerDisplay, setFieldPlayerDisplay } = useTheme();
  const selectedPalette = themePalettes.find(({ id }) => id === theme) ?? themePalettes[0];

  return (
    <PageLayout className="settings-page">
      <PageHeader>
        <h1>{copy.settings}</h1>
      </PageHeader>
      <section className="settings-section" aria-labelledby="settings-appearance-title">
        <h2 id="settings-appearance-title">{copy.appearance}</h2>
        <div className="settings-appearance-fields">
          <label className="settings-theme-field">
            <span className="settings-field-label">{copy.fieldPlayerDisplay}</span>
            <select
              className="ui-control settings-mode-select"
              value={fieldPlayerDisplay}
              onChange={(event) =>
                setFieldPlayerDisplay(event.target.value === 'portraits' ? 'portraits' : 'markers')
              }
            >
              <option value="markers">{copy.fieldDisplays.markers}</option>
              <option value="portraits">{copy.fieldDisplays.portraits}</option>
            </select>
          </label>
          <label className="settings-theme-field">
            <span className="settings-field-label">{copy.colorMode}</span>
            <select
              className="ui-control settings-mode-select"
              value={mode}
              onChange={(event) => setMode(event.target.value === 'dark' ? 'dark' : 'light')}
            >
              <option value="light">{copy.modes.light}</option>
              <option value="dark">{copy.modes.dark}</option>
            </select>
          </label>
          <div className="settings-theme-field">
            <span className="settings-field-label">{copy.theme}</span>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger
                className="ui-control settings-theme-trigger"
                aria-label={`${copy.theme}: ${copy.themes[theme]}`}
              >
                <span>{copy.themes[theme]}</span>
                <ThemeSwatches palette={mode === 'dark' ? selectedPalette.dark : selectedPalette} />
                <ChevronDown size={16} aria-hidden="true" />
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  className="ui-dropdown settings-theme-options"
                  align="start"
                  sideOffset={4}
                  collisionPadding={8}
                >
                  <DropdownMenu.RadioGroup
                    aria-label={copy.theme}
                    value={theme}
                    onValueChange={selectTheme}
                  >
                    {themePalettes.map((palette) => (
                      <DropdownMenu.RadioItem
                        key={palette.id}
                        className="ui-dropdown-item settings-theme-option"
                        value={palette.id}
                      >
                        <span className="settings-theme-indicator" aria-hidden="true">
                          <DropdownMenu.ItemIndicator>✓</DropdownMenu.ItemIndicator>
                        </span>
                        <span>{copy.themes[palette.id]}</span>
                        <ThemeSwatches palette={mode === 'dark' ? palette.dark : palette} />
                      </DropdownMenu.RadioItem>
                    ))}
                  </DropdownMenu.RadioGroup>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        </div>
      </section>
    </PageLayout>
  );

  function selectTheme(value: string) {
    const palette = themePalettes.find(({ id }) => id === value);
    if (palette) setTheme(palette.id);
  }
}

function ThemeSwatches({ palette }: { palette: { primary: string; secondary: string } }) {
  return (
    <span className="settings-theme-swatches" aria-hidden="true">
      <span style={{ backgroundColor: palette.primary }} />
      <span style={{ backgroundColor: palette.secondary }} />
    </span>
  );
}
