import { Appearance } from 'react-native';
import Storage from 'expo-sqlite/kv-store';
import { isNight } from './sun';

/**
 * Appearance (Account > Settings): follow the phone, or always light or dark. The choice is read synchronously when the
 * app starts, because every screen builds its styles from the palette at load; so a change applies after a restart.
 */
export type ThemeMode = 'auto' | 'system' | 'light' | 'dark';

const KEY = 'routify.theme';

function readMode(): ThemeMode {
  try {
    const v = Storage.getItemSync(KEY);
    return v === 'auto' || v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

const PLACE = 'routify.theme.place';

/** Sunset to sunrise where the rider was when they chose it; without a place, dark from 19:00 to 07:00. */
function darkNow(): boolean {
  try {
    const [lat, lng] = (Storage.getItemSync(PLACE) ?? '').split(',').map(Number);
    if (lat && lng) return isNight(new Date(), lat, lng);
  } catch { /* by the clock */ }
  const hour = new Date().getHours();
  return hour >= 19 || hour < 7;
}

export function saveThemePlace(latitude: number, longitude: number) {
  try { Storage.setItemSync(PLACE, `${latitude},${longitude}`); } catch { /* by the clock */ }
}

export const themeMode: ThemeMode = readMode();
export const isDark: boolean = themeMode === 'dark' || (themeMode === 'auto' && darkNow()) || (themeMode === 'system' && Appearance.getColorScheme() === 'dark');

export function saveThemeMode(mode: ThemeMode) {
  try { Storage.setItemSync(KEY, mode); } catch { /* stays as it was */ }
}

export const THEME_LABEL: Record<ThemeMode, string> = { auto: 'Sunset to sunrise', system: 'System', light: 'Light', dark: 'Dark' };
