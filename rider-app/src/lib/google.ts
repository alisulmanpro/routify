import { Platform } from 'react-native';
import { googleErrorText, googleSignInAvailable, type GoogleClientIds } from './googleSignIn';

/**
 * "Continue with Google" on the phone: asks Google which account the rider picks and returns a Google ID token. The API
 * (POST /auth/google) checks that token and signs the rider in; nothing here can sign anybody in by itself.
 *
 * The native module is not in Expo Go (and not on the web build), so it is loaded only when needed and only inside a
 * try/catch: where it is missing, the Google button is simply not shown.
 */

// Written out in full so Expo can put the values into the bundle at build time.
export const GOOGLE_IDS: GoogleClientIds = {
  webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() || undefined,
  iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim() || undefined,
};

type NativeGoogle = typeof import('react-native-nitro-google-signin');

let native: NativeGoogle | null | undefined;
function loadNative(): NativeGoogle | null {
  if (native !== undefined) return native;
  if (Platform.OS === 'web') return (native = null);
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily so Expo Go and the web build do not crash on startup
    native = require('react-native-nitro-google-signin') as NativeGoogle;
  } catch {
    native = null;
  }
  return native;
}

/** True when this build can open Google's account picker (a development or store build with the client id). */
export function googleNativeAvailable(serverEnabled: boolean | undefined): boolean {
  return googleSignInAvailable(Platform.OS, GOOGLE_IDS, serverEnabled) && loadNative() !== null;
}

let configured = false;

export type GoogleResult = { ok: true; idToken: string } | { ok: false; cancelled: boolean; message: string | null };

/**
 * Opens Google's account picker. `ok: true` carries the ID token for the API; `cancelled` means the rider closed the picker
 * (say nothing); otherwise `message` is what to show.
 */
export async function pickGoogleAccount(): Promise<GoogleResult> {
  const google = loadNative();
  if (!google || !GOOGLE_IDS.webClientId) return { ok: false, cancelled: false, message: googleErrorText('DEVELOPER_ERROR') };
  try {
    if (!configured) {
      google.GoogleOneTapSignIn.configure({ webClientId: GOOGLE_IDS.webClientId, iosClientId: GOOGLE_IDS.iosClientId ?? null });
      configured = true;
    }
    const response = await google.GoogleOneTapSignIn.presentExplicitSignIn();
    if (google.isSuccessResponse(response) && response.data.idToken) return { ok: true, idToken: response.data.idToken };
    if (google.isCancelledResponse(response)) return { ok: false, cancelled: true, message: null };
    return { ok: false, cancelled: false, message: googleErrorText(undefined) };
  } catch (err) {
    const code = google.isErrorWithCode(err) ? err.code : undefined;
    const message = googleErrorText(code);
    return { ok: false, cancelled: message === null, message };
  }
}
