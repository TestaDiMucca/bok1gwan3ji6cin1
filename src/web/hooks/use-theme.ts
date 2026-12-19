import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useLayoutEffect,
  useState,
} from 'react';
import type { ReactNode } from 'react';

export const themePalettes = [
  {
    id: 'field',
    primary: '#184739',
    primaryHover: '#102f26',
    secondary: '#24556b',
    secondarySurface: '#e2eff2',
    secondaryBorder: '#b7c7b7',
    dark: {
      primary: '#91cdb0',
      primaryHover: '#afe0c9',
      secondary: '#91c9e0',
      secondarySurface: '#20353b',
      secondaryBorder: '#44636b',
    },
  },
  {
    id: 'coast',
    primary: '#1f566f',
    primaryHover: '#163e51',
    secondary: '#874c2c',
    secondarySurface: '#f4e8dd',
    secondaryBorder: '#d9c0ad',
    dark: {
      primary: '#8ecae6',
      primaryHover: '#b1def2',
      secondary: '#e4b18b',
      secondarySurface: '#392b24',
      secondaryBorder: '#72513e',
    },
  },
  {
    id: 'ember',
    primary: '#783a36',
    primaryHover: '#572823',
    secondary: '#80601f',
    secondarySurface: '#f2ecd9',
    secondaryBorder: '#d6c99f',
    dark: {
      primary: '#efa9a0',
      primaryHover: '#ffc5bd',
      secondary: '#e6c278',
      secondarySurface: '#392f1e',
      secondaryBorder: '#705d36',
    },
  },
  {
    id: 'orchid',
    primary: '#513c74',
    primaryHover: '#3a2958',
    secondary: '#286d66',
    secondarySurface: '#e1efeb',
    secondaryBorder: '#b8d1cb',
    dark: {
      primary: '#c6aff0',
      primaryHover: '#dfcffb',
      secondary: '#8dd1bf',
      secondarySurface: '#203831',
      secondaryBorder: '#41665a',
    },
  },
  {
    id: 'slate',
    primary: '#3d5367',
    primaryHover: '#2c3e50',
    secondary: '#8a4754',
    secondarySurface: '#f3e6e7',
    secondaryBorder: '#d7bfc3',
    dark: {
      primary: '#b0c9df',
      primaryHover: '#c8dcf0',
      secondary: '#efafbc',
      secondarySurface: '#392730',
      secondaryBorder: '#704753',
    },
  },
] as const;

export type ThemeId = (typeof themePalettes)[number]['id'];
export type ColorMode = 'light' | 'dark';
export type FieldPlayerDisplay = 'markers' | 'portraits';

interface ThemeSettings {
  readonly theme: ThemeId;
  readonly setTheme: (theme: ThemeId) => void;
  readonly mode: ColorMode;
  readonly setMode: (mode: ColorMode) => void;
  readonly fieldPlayerDisplay: FieldPlayerDisplay;
  readonly setFieldPlayerDisplay: (display: FieldPlayerDisplay) => void;
}

const themeStorageKey = 'the-baseball.theme';
const modeStorageKey = 'the-baseball.color-mode';
const fieldDisplayStorageKey = 'the-baseball.field-player-display';
const defaultTheme: ThemeId = 'field';
const ThemeContext = createContext<ThemeSettings | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState(readSavedTheme);
  const [mode, setMode] = useState(readSavedMode);
  const [fieldPlayerDisplay, setFieldPlayerDisplay] = useState(readSavedFieldDisplay);
  const updateTheme = useCallback((value: ThemeId) => setTheme(value), []);

  useLayoutEffect(() => {
    const palette = themePalettes.find(({ id }) => id === theme) ?? themePalettes[0];
    const colors = mode === 'dark' ? palette.dark : palette;
    const element = document.documentElement;
    element.dataset.colorMode = mode;
    const root = element.style;
    root.setProperty('--primary', colors.primary);
    root.setProperty('--primary-hover', colors.primaryHover);
    root.setProperty('--accent', colors.secondarySurface);
    root.setProperty('--accent-foreground', colors.secondary);
    root.setProperty('--accent-border', colors.secondaryBorder);
    root.setProperty('--league-coast', colors.secondary);
    root.setProperty('--league-coast-surface', colors.secondarySurface);
    // Scorebugs and fielders retain dark fills for their light labels.
    root.setProperty('--scorebug-background', palette.primary);
    root.setProperty('--scorebug-fill', palette.primaryHover);
    root.setProperty('--scorebug-team', palette.secondary);
    root.setProperty('--scorebug-active-team', palette.secondary);
    root.setProperty(
      '--scorebug-outline',
      mode === 'dark' ? colors.secondary : palette.secondaryBorder,
    );
    root.setProperty('--field-wall', palette.primaryHover);
    root.setProperty('--field-base-outline', palette.primary);
    root.setProperty('--field-fielder', palette.primary);
    try {
      window.localStorage.setItem(themeStorageKey, theme);
      window.localStorage.setItem(modeStorageKey, mode);
      window.localStorage.setItem(fieldDisplayStorageKey, fieldPlayerDisplay);
    } catch {
      // Keep the selected palette active when browser storage is unavailable.
    }
  }, [theme, mode, fieldPlayerDisplay]);

  return createElement(
    ThemeContext.Provider,
    {
      value: {
        theme,
        setTheme: updateTheme,
        mode,
        setMode,
        fieldPlayerDisplay,
        setFieldPlayerDisplay,
      },
    },
    children,
  );
}

export function useTheme(): ThemeSettings {
  const settings = useContext(ThemeContext);
  if (!settings) throw new Error('Theme settings are not available.');
  return settings;
}

function readSavedTheme(): ThemeId {
  try {
    const saved = window.localStorage.getItem(themeStorageKey);
    return themePalettes.find(({ id }) => id === saved)?.id ?? defaultTheme;
  } catch {
    return defaultTheme;
  }
}

function readSavedMode(): ColorMode {
  try {
    return window.localStorage.getItem(modeStorageKey) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function readSavedFieldDisplay(): FieldPlayerDisplay {
  try {
    return window.localStorage.getItem(fieldDisplayStorageKey) === 'portraits'
      ? 'portraits'
      : 'markers';
  } catch {
    return 'markers';
  }
}
