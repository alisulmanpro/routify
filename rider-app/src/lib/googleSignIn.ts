// The rules of "Continue with Google" that need no phone to check: when the button is shown and what to tell the rider when it fails.
// The native call itself is in google.ts.

export type GoogleClientIds = { webClientId?: string; iosClientId?: string };

/**
 * Whether iOS builds may show "Continue with Google".
 *
 * RISK, App Store guideline 4.8: an iOS app that offers a third-party login like Google must also offer an equivalent
 * privacy-focused login (in practice Sign in with Apple), or App Review may reject it. Turned on by the owner's decision
 * (6 Dec 2026) before Sign in with Apple exists; the backend side of Apple sign-in is ready on the
 * feat/sign-in-with-apple-backend branch if review asks for it. Set this back to false to hide Google on iOS again.
 */
export const GOOGLE_ON_IOS = true;

/**
 * Whether to show "Continue with Google": the API must have it switched on (GET /config says googleSignIn), this build must
 * carry the Google client id(s), and the platform must be allowed (Android, and iOS while GOOGLE_ON_IOS is true; iOS also
 * needs its own iOS client id).
 */
export function googleSignInAvailable(os: string, ids: GoogleClientIds, serverEnabled: boolean | undefined, iosAllowed: boolean = GOOGLE_ON_IOS): boolean {
  if (serverEnabled !== true || !ids.webClientId) return false;
  if (os === 'android') return true;
  if (os === 'ios') return iosAllowed && !!ids.iosClientId;
  return false;
}

/** What the iOS URL scheme for a Google iOS client id is: the client id with its parts reversed ("123-abc.apps.googleusercontent.com"). */
export function googleIosUrlScheme(iosClientId: string | undefined): string | null {
  const suffix = '.apps.googleusercontent.com';
  const id = (iosClientId ?? '').trim();
  return id.endsWith(suffix) && id.length > suffix.length ? `com.googleusercontent.apps.${id.slice(0, -suffix.length)}` : null;
}

/**
 * The message for a failed Google sign-in, from the native error code. null = say nothing: the rider closed the Google dialog,
 * or a sign-in is already running.
 */
export function googleErrorText(code: string | undefined): string | null {
  switch (code) {
    case 'SIGN_IN_CANCELLED':
    case 'IN_PROGRESS':
      return null;
    case 'PLAY_SERVICES_NOT_AVAILABLE':
      return 'Google Play services are missing or out of date on this phone. Update them, or sign in with your email and password.';
    case 'DEVELOPER_ERROR':
      return 'Google sign-in is not set up correctly for this version of the app. Please sign in with your email and password.';
    default:
      return 'Could not sign in with Google. Please try again, or use your email and password.';
  }
}
