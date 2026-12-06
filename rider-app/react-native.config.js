// "Continue with Google" runs on Android and iOS (see src/lib/googleSignIn.ts). Google's iOS SDK pod
// (GoogleSignIn -> AppCheckCore) needs modular headers for GoogleUtilities and RecaptchaInterop or "pod install" fails with
// static libraries; app.json gives them through expo-build-properties (ios.extraPods).
module.exports = {
  dependencies: {},
};
