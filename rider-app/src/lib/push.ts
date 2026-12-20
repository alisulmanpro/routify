import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { del, post } from './api';

const TOKEN_KEY = 'routify.pushToken';

// A notification that arrives while the app is open still shows as a banner (the server only pushes what is worth seeing).
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

/**
 * Asks for notification permission (once; the system remembers the answer), gets this phone's Expo push token and gives it
 * to the server, which pushes to it when something happens and the app is closed or in the background. Never throws:
 * a rider who says no, or a phone without push (simulator, no Google services), simply gets no notifications.
 */
export async function registerForPush(): Promise<void> {
  try {
    if (!Device.isDevice) return;
    // iOS push is switched on in app.config.js (it needs the Push Notifications capability in the Apple profile).
    if (Platform.OS === 'ios' && !Constants.expoConfig?.extra?.iosPush) return;
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', { name: 'Routify', importance: Notifications.AndroidImportance.HIGH });
    }
    let permission = await Notifications.getPermissionsAsync();
    if (!permission.granted && permission.canAskAgain) permission = await Notifications.requestPermissionsAsync();
    if (!permission.granted) return;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const { data: token } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    await post('/v2/push-token', { token, platform: Platform.OS === 'ios' ? 'ios' : 'android' });
    await AsyncStorage.setItem(TOKEN_KEY, token);
  } catch (err) {
    console.warn('[push] registration failed', err);
  }
}

/** Sign-out: this phone stops getting this rider's notifications. Call while still signed in. */
export async function unregisterPush(): Promise<void> {
  try {
    const token = await AsyncStorage.getItem(TOKEN_KEY);
    await del('/v2/push-token', token ? { token } : {});
    await AsyncStorage.removeItem(TOKEN_KEY);
  } catch { /* the server also drops dead tokens by itself */ }
}

export type PushTarget = { screen?: string; routeId?: string };

/** Where a tapped notification goes. Only screens the server names (and the app knows) open. */
export function targetOf(response: Notifications.NotificationResponse | null): PushTarget | null {
  const data = response?.notification.request.content.data as PushTarget | undefined;
  return data && typeof data.screen === 'string' ? data : null;
}

export { Notifications };
