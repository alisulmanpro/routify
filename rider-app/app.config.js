// Extends app.json. The Google Maps key comes from the environment (.env locally, EAS environment
// variables for cloud builds) so it is never committed.

// "Continue with Google" on iOS needs the iOS client id's reversed form registered as a URL scheme, which the plugin below
// does. Android needs no plugin. With no iOS client id (EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID) the plugin is left out, because it
// stops the build when its scheme is missing, and the iOS app then hides the Google button (src/lib/googleSignIn.ts).
const IOS_SUFFIX = '.apps.googleusercontent.com';
const iosClientId = (process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || '').trim();
const googleIosPlugin = iosClientId.endsWith(IOS_SUFFIX) && iosClientId.length > IOS_SUFFIX.length
  ? [['react-native-nitro-google-signin', { iosUrlScheme: `com.googleusercontent.apps.${iosClientId.slice(0, -IOS_SUFFIX.length)}` }]]
  : [];

// iOS push notifications are OFF for now: turning them on adds the Push Notifications capability to the app's provisioning
// profile, which needs an Apple Developer login in `eas build` (and an APNs key). Until that is done the notifications plugin
// is left out. This must not depend on the platform or the machine: EAS evaluates this file on your laptop and again on its
// build server, and the two results must be identical (the runtime version is a fingerprint of the config). Android keeps
// push: without the plugin its notification permission is added here by hand.
// To turn push on for iOS: set IOS_PUSH to true, run `npx eas-cli build --platform ios --profile production` interactively,
// answer Yes to "set up Push Notifications" and log in to Apple once.
const IOS_PUSH = false;
const isPushPlugin = (plugin) => (Array.isArray(plugin) ? plugin[0] : plugin) === 'expo-notifications';
const androidPermissions = (config) => {
  const list = (config.android && config.android.permissions) || [];
  return IOS_PUSH || list.includes('android.permission.POST_NOTIFICATIONS') ? list : [...list, 'android.permission.POST_NOTIFICATIONS'];
};

// Expo applies the notifications package's own plugin even when it is not listed, and on iOS it adds the aps-environment
// entitlement, which the current provisioning profile does not allow. Take it out again while iOS push is off.
const { withEntitlementsPlist } = require('expo/config-plugins');
const withoutApsEntitlement = (config) => (IOS_PUSH ? config : withEntitlementsPlist(config, (c) => {
  delete c.modResults['aps-environment'];
  return c;
}));

module.exports = ({ config }) => withoutApsEntitlement({
  ...config,
  extra: { ...config.extra, iosPush: IOS_PUSH },
  android: { ...config.android, permissions: androidPermissions(config) },
  plugins: [
    ...(config.plugins || []).filter((plugin) => IOS_PUSH || !isPushPlugin(plugin)),
    ...googleIosPlugin,
    ['react-native-maps', {
      androidGoogleMapsApiKey: process.env.GOOGLE_MAPS_ANDROID_API_KEY,
      iosGoogleMapsApiKey: process.env.GOOGLE_MAPS_IOS_API_KEY,
    }],
  ],
});
