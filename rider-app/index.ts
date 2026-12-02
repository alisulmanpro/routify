import { registerRootComponent } from 'expo';

import App from './App';
import { withConfigGate } from './src/components/ConfigGate';
import { withUpdateGate } from './src/components/UpdateGate';
import { withSentry } from './src/lib/sentry';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
// The update gate asks the API which app versions it still supports before the app opens (see UpdateGate).
// A release build without an https EXPO_PUBLIC_API_URL shows a "not set up correctly" screen instead of opening (ConfigGate).
// Errors and crashes go to Sentry in release builds with EXPO_PUBLIC_SENTRY_DSN (src/lib/sentry.ts).
registerRootComponent(withSentry(withConfigGate(withUpdateGate(App))));
