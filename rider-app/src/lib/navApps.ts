import { Linking, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Delivery } from './types';
import { getPrefs, type Vehicle } from './prefs';

// Google Maps' travel modes for the rider's vehicle: [web link, Android intent].
const TRAVEL: Record<Vehicle, [string, string]> = { car: ['driving', 'd'], van: ['driving', 'd'], lorry: ['driving', 'd'], bicycle: ['bicycling', 'b'], scooter: ['two-wheeler', 'l'] };

/**
 * Which app gives turn-by-turn directions to a stop. "routify" is the app's own navigation screen (the map and next-stop
 * card of Live navigation): nothing is launched. "ask" means the rider is asked each time.
 */
export type NavApp = 'google' | 'waze' | 'routify';
export type NavPreference = NavApp | 'ask';

export const NAV_APP_LABEL: Record<NavPreference, string> = { google: 'Google Maps', waze: 'Waze', routify: 'Routify map', ask: 'Ask every time' };

const KEY = 'routify.navApp';

export async function loadNavPreference(): Promise<NavPreference> {
  try {
    const value = await AsyncStorage.getItem(KEY);
    return value === 'google' || value === 'waze' || value === 'routify' ? value : 'ask';
  } catch {
    return 'ask';
  }
}

export async function saveNavPreference(pref: NavPreference): Promise<void> {
  try {
    if (pref === 'ask') await AsyncStorage.removeItem(KEY);
    else await AsyncStorage.setItem(KEY, pref);
  } catch { /* the choice just is not remembered */ }
}

/** Where the directions go: exact coordinates when the address was located, else the address text. */
function target(delivery: Delivery) {
  const { address } = delivery;
  // Approximate coordinates only point at the area, so let the app search the full address instead.
  const point = address.geocoded && address.latitude != null && address.longitude != null ? { lat: address.latitude, lng: address.longitude } : null;
  return { point, text: address.raw };
}

/** Deep links for one stop, app first and a web page as the fallback when the app is not installed. */
export function directionsUrls(app: Exclude<NavApp, 'routify'>, delivery: Delivery): { app: string; web: string } {
  const { point, text } = target(delivery);
  if (app === 'waze') {
    const query = point ? `ll=${point.lat},${point.lng}` : `q=${encodeURIComponent(text)}`;
    return { app: `waze://?${query}&navigate=yes`, web: `https://waze.com/ul?${query}&navigate=yes` };
  }
  const destination = point ? `${point.lat},${point.lng}` : text;
  const [travel, mode] = TRAVEL[getPrefs().vehicle];
  const web = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}&travelmode=${travel}&dir_action=navigate`;
  return { app: Platform.OS === 'android' ? `google.navigation:q=${encodeURIComponent(destination)}&mode=${mode}` : web, web };
}

/** Opens the chosen app. Resolves false when nothing could be opened. "routify" opens nothing: the caller stays in the app. */
export async function openDirectionsIn(app: NavApp, delivery: Delivery): Promise<boolean> {
  if (app === 'routify') return true;
  const urls = directionsUrls(app, delivery);
  try {
    await Linking.openURL(urls.app);
    return true;
  } catch {
    try {
      await Linking.openURL(urls.web);
      return true;
    } catch {
      return false;
    }
  }
}
