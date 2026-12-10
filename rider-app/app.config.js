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
// profile, which needs an Apple Developer login in `eas build` (and an APNs key). Until that is done the iOS build leaves the
// notifications plugin out, so the existing credentials keep working. Android is not affected.
// To turn iOS push on: set IOS_PUSH to true, run `npx eas-cli build --platform ios --profile production` interactively, answer
// Yes to "set up Push Notifications" and log in to Apple once.
const IOS_PUSH = false;
const dropPushPlugin = process.env.EAS_BUILD_PLATFORM === 'ios' && !IOS_PUSH;
const isPushPlugin = (plugin) => (Array.isArray(plugin) ? plugin[0] : plugin) === 'expo-notifications';

module.exports = ({ config }) => ({
  ...config,
  extra: { ...config.extra, iosPush: IOS_PUSH },
  plugins: [
    ...(config.plugins || []).filter((plugin) => !(dropPushPlugin && isPushPlugin(plugin))),
    ...googleIosPlugin,
    ['react-native-maps', {
      androidGoogleMapsApiKey: process.env.GOOGLE_MAPS_ANDROID_API_KEY,
      iosGoogleMapsApiKey: process.env.GOOGLE_MAPS_IOS_API_KEY,
    }],
  ],
});
