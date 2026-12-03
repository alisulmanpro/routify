// "Continue with Google" is Android-only for now (iOS needs Sign in with Apple first, App Store rule 4.8; see
// src/lib/googleSignIn.ts). Keeping the Google package out of the iOS build also keeps Google's iOS SDK out of the app:
// its pod (GoogleSignIn -> AppCheckCore) breaks "pod install" with static libraries.
// When Google is enabled on iOS, delete the `ios: null` line and give the Podfile modular headers for
// GoogleUtilities and RecaptchaInterop (expo-build-properties, ios.extraPods with modular_headers).
module.exports = {
  dependencies: {
    'react-native-nitro-google-signin': { platforms: { ios: null } },
  },
};
