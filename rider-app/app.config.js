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

module.exports = ({ config }) => ({
  ...config,
  plugins: [
    ...(config.plugins || []),
    ...googleIosPlugin,
    ['react-native-maps', {
      androidGoogleMapsApiKey: process.env.GOOGLE_MAPS_ANDROID_API_KEY,
      iosGoogleMapsApiKey: process.env.GOOGLE_MAPS_IOS_API_KEY,
    }],
  ],
});
