import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { Camera } from 'expo-camera';

// The permissions asked for on onboarding, one screen each. Every feature still asks again itself when it needs one
// (scanning, the route map, navigation), so "Not now" here never blocks anything.

export type PermissionStep = 'location' | 'camera';
export type PermissionState = { granted: boolean; canAskAgain: boolean };

// Notifications are not asked for: the app sends no notifications yet. When push is built, add the step back together with
// expo-notifications and the POST_NOTIFICATIONS permission in app.json.
export const PERMISSION_STEPS: PermissionStep[] = ['location', 'camera'];

export async function checkPermission(step: PermissionStep): Promise<PermissionState> {
  try {
    return pick(step === 'location' ? await Location.getForegroundPermissionsAsync() : await Camera.getCameraPermissionsAsync());
  } catch (err) {
    console.warn(`[permissions] check ${step} failed`, err);
    return { granted: false, canAskAgain: true };
  }
}

export async function requestPermission(step: PermissionStep): Promise<PermissionState> {
  try {
    return pick(step === 'location' ? await Location.requestForegroundPermissionsAsync() : await Camera.requestCameraPermissionsAsync());
  } catch (err) {
    console.warn(`[permissions] request ${step} failed`, err);
    return { granted: false, canAskAgain: true };
  }
}

const pick = (p: { granted: boolean; canAskAgain: boolean }): PermissionState => ({ granted: p.granted, canAskAgain: p.canAskAgain });

// Onboarding shows once per device, after the first sign-in.
const KEY = 'dp_onboarding_done_v1';

export async function onboardingDone(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(KEY)) === '1';
  } catch {
    return true;
  }
}

export async function finishOnboarding(): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, '1');
  } catch { /* shows again next launch at worst */ }
}
