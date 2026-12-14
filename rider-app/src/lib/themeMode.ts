import { Appearance } from 'react-native';
import Storage from 'expo-sqlite/kv-store';

/**
 * Appearance (Account > Settings): follow the phone, or always light or dark. The choice is read synchronously when the
 * app starts, because every screen builds its styles from the palette at load; so a change applies after a restart.
 */
export type ThemeMode = 'system' | 'light' | 'dark';

const KEY = 'routify.theme';

function readMode(): ThemeMode {
  try {
    const v = Storage.getItemSync(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

export const themeMode: ThemeMode = readMode();
export const isDark: boolean = themeMode === 'dark' || (themeMode === 'system' && Appearance.getColorScheme() === 'dark');

export function saveThemeMode(mode: ThemeMode) {
  try { Storage.setItemSync(KEY, mode); } catch { /* stays as it was */ }
}

export const THEME_LABEL: Record<ThemeMode, string> = { system: 'System', light: 'Light', dark: 'Dark' };
