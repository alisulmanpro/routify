import { setStatusBarStyle, StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Platform, Pressable, StatusBar as NativeStatusBar, Text, View } from 'react-native';
import { useCallback, useEffect, useState } from 'react';
import * as SplashScreen from 'expo-splash-screen';
import { createNavigationContainerRef, NavigationContainer, DefaultTheme, useFocusEffect, type ParamListBase } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator, type BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { AuthProvider, useAuth } from './src/lib/auth';
import { registerForPush, Notifications, targetOf } from './src/lib/push';
import { popTabToTop, SCREEN_NAMES, type ScreenName, TAB_ROOTS, TabContext, useNav, type TabName } from './src/lib/nav';
import { ServiceAreaProvider } from './src/lib/serviceArea';
import { QueryProvider } from './src/lib/query';
import { Ionicons } from '@expo/vector-icons';
import { colors, light, spacing } from './src/lib/theme';
import Login from './src/screens/Login';
import Register from './src/screens/Register';
import ForgotPassword from './src/screens/ForgotPassword';
import Onboarding from './src/screens/Onboarding';
import { onboardingDone } from './src/lib/permissions';
import { configureRevenueCat, identifyRider } from './src/lib/revenuecat';
import AnimatedSplash from './src/components/AnimatedSplash';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import { RootErrorFallback, ScreenErrorFallback } from './src/components/ErrorScreens';
import { installClientErrorReporting } from './src/lib/clientErrors';

// Catch JS errors outside React's boundaries too; the reporter is fire-and-forget.
installClientErrorReporting();
// Once per app launch (no-op in Expo Go or without a key).
configureRevenueCat();
// The native splash stays up until AnimatedSplash has drawn its first frame (it takes over seamlessly).
void SplashScreen.preventAutoHideAsync().catch(() => {});
import Dashboard from './src/screens/Dashboard';
import RouteMapScreen from './src/screens/RouteMapScreen';
import NewRoute from './src/screens/NewRoute';
import AddStops from './src/screens/AddStops';
import RoutePreview from './src/screens/RoutePreview';
import RouteDetail from './src/screens/RouteDetail';
import LiveNavigation from './src/screens/LiveNavigation';
import DeliveryDetail from './src/screens/DeliveryDetail';
import RouteComplete from './src/screens/RouteComplete';
import History from './src/screens/History';
import Reports from './src/screens/Reports';
import SubscriptionScreen from './src/screens/Subscription';
import Paywall from './src/screens/Paywall';
import Account from './src/screens/Account';
import AreaPicker from './src/screens/AreaPicker';

type IconName = React.ComponentProps<typeof Ionicons>['name'];
const TABS: { key: TabName; label: string; icon: IconName }[] = [
  { key: 'home', label: 'Home', icon: 'home-outline' },
  { key: 'history', label: 'History', icon: 'time-outline' },
  { key: 'reports', label: 'Reports', icon: 'bar-chart-outline' },
  { key: 'account', label: 'Account', icon: 'person-outline' },
];

// Screens already redesigned on the light design_pref theme: the strip above them goes light too, and they draw their
// own back arrow, so the Back bar is hidden (the Android back button still works).
const LIGHT_SCREENS = new Set(['Dashboard', 'AddStops', 'NewRoute', 'RoutePreview', 'RouteMapScreen', 'AreaPicker', 'DeliveryDetail', 'RouteComplete', 'LiveNavigation', 'RouteDetail', 'History', 'Reports', 'Account', 'Paywall', 'SubscriptionScreen']);

// Every screen can be opened in any tab's stack (navigate() pushes onto the current tab), as with the old navigator.
const SCREENS = SCREEN_NAMES;

function ScreenRouter() {
  const { current, goBack } = useNav();

  // `current.params` has the right type in each case (see ScreenParams in src/lib/nav.tsx).
  switch (current.name) {
    case 'Dashboard': return <Dashboard />;
    case 'RouteMapScreen': return <RouteMapScreen reveal={!!current.params?.reveal} routeId={current.params?.routeId} />;
    case 'NewRoute': return <NewRoute initialDate={current.params?.date} />;
    // A finished route's summary, from History.
    case 'RouteDetail': return <RouteDetail id={current.params.id} />;
    case 'AddStops': return <AddStops name={current.params.name} date={current.params.date} routeId={current.params.routeId} />;
    case 'RoutePreview': return <RoutePreview name={current.params?.name} date={current.params?.date} ids={current.params?.ids} routeId={current.params?.routeId} />;
    case 'LiveNavigation': return <LiveNavigation />;
    // The screens below stay mounted and reload on focus, so going back is enough.
    case 'DeliveryDetail': return <DeliveryDetail id={current.params.id} initialStep={current.params.step} onDone={goBack} />;
    case 'AreaPicker': return <AreaPicker routeId={current.params.routeId} />;
    case 'RouteComplete': return <RouteComplete routeId={current.params.routeId} />;
    case 'History': return <History />;
    case 'Reports': return <Reports />;
    case 'SubscriptionScreen': return <SubscriptionScreen />;
    case 'Paywall': return <Paywall toHome={current.params?.toHome} retryDate={current.params?.retryDate} />;
    case 'Account': return <Account />;
    default: return <Dashboard />;
  }
}

function BackBar() {
  const { canGoBack, goBack: back, current } = useNav();
  // Android's back button/gesture is handled by the stack navigator itself.
  if (!canGoBack || LIGHT_SCREENS.has(current.name)) return null;
  return (
    <View style={{ paddingHorizontal: spacing(5), paddingTop: spacing(3), backgroundColor: colors.bg }}>
      <Pressable accessibilityRole="button" onPress={back} hitSlop={10} style={{ alignSelf: 'flex-start', backgroundColor: colors.surfaceRaised, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 99 }}><Text style={{ color: '#CFC5FF', fontWeight: '800', fontSize: 13 }}>‹  Back</Text></Pressable>
    </View>
  );
}

/** One screen of a stack: the safe area behind the status bar follows the screen (light for redesigned screens, dark navy for the rest). */
function ScreenHost() {
  const insets = useSafeAreaInsets();
  const { current } = useNav();
  const isLight = LIGHT_SCREENS.has(current.name);
  // Several screens stay mounted now, so the status bar follows whichever one is in view.
  useFocusEffect(useCallback(() => { setStatusBarStyle(isLight ? light.statusBar : 'light'); }, [isLight]));
  return (
    <View style={{ flex: 1, backgroundColor: isLight ? light.background : colors.bg, paddingTop: insets.top }}>
      <BackBar />
      <View style={{ flex: 1 }}>
        {/* One broken screen shows a way out instead of closing the app; opening another screen tries again. */}
        <ErrorBoundary context="screen" screen={current.name} resetKeys={[current.name, current.params]} fallback={(p) => <ScreenErrorFallback {...p} />}>
          <ScreenRouter />
        </ErrorBoundary>
      </View>
    </View>
  );
}

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();

function TabStack({ tab }: { tab: TabName }) {
  return (
    <TabContext.Provider value={tab}>
      <Stack.Navigator initialRouteName={TAB_ROOTS[tab]} screenOptions={{ headerShown: false, animation: 'slide_from_right' }}>
        {SCREENS.map((name) => <Stack.Screen key={name} name={name} component={ScreenHost} />)}
      </Stack.Navigator>
    </TabContext.Provider>
  );
}

const HomeStack = () => <TabStack tab="home" />;
const HistoryStack = () => <TabStack tab="history" />;
const ReportsStack = () => <TabStack tab="reports" />;
const AccountStack = () => <TabStack tab="account" />;
const TAB_STACKS: Record<TabName, () => React.JSX.Element> = { home: HomeStack, history: HistoryStack, reports: ReportsStack, account: AccountStack };

function TabBar({ state, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const activeTab = state.routes[state.index].name;
  return (
    <View style={{ flexDirection: 'row', borderTopWidth: 1, borderTopColor: light.border, backgroundColor: light.background, paddingHorizontal: 8, paddingTop: 8, paddingBottom: 6 + insets.bottom }}>
      {TABS.map((t) => {
        const active = activeTab === t.key;
        const color = active ? light.link : light.textSecondary;
        return (
          <Pressable
            key={t.key}
            // Tapping the open tab takes it back to its first screen; another tab opens where it was left.
            onPress={() => { if (active) popTabToTop(navigation.dispatch, state, t.key); else navigation.navigate(t.key); }}
            style={{ flex: 1, alignItems: 'center', paddingVertical: 6 }}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
          >
            <Ionicons name={t.icon} size={24} color={color} />
            <Text numberOfLines={1} style={{ fontSize: 12, marginTop: 3, color, fontWeight: active ? '600' : '500' }}>{t.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const THEME = { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: light.background } };

const PUSH_SCREENS = new Set<ScreenName>(['RoutePreview', 'RouteMapScreen', 'SubscriptionScreen', 'Paywall']);

const navRef = createNavigationContainerRef<ParamListBase>();

/** Opens the screen a tapped notification names, also when the tap is what started the app (the app may still be loading). */
function PushRouter() {
  useEffect(() => {
    let cancelled = false;
    const open = (response: Notifications.NotificationResponse | null) => {
      const target = targetOf(response);
      if (!target?.screen || !PUSH_SCREENS.has(target.screen as ScreenName)) return;
      const go = (tries: number) => {
        if (cancelled) return;
        if (navRef.isReady()) {
          navRef.navigate('home', { screen: target.screen, params: target.routeId ? { routeId: target.routeId } : undefined });
        } else if (tries > 0) setTimeout(() => go(tries - 1), 500);
      };
      go(20);
    };
    void Notifications.getLastNotificationResponseAsync().then(open);
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => { cancelled = true; sub.remove(); };
  }, []);
  return null;
}

function AuthedApp() {
  const { user } = useAuth();
  // Purchases follow the Routify account, so RevenueCat knows the rider by their user id.
  useEffect(() => { if (user?.id) void identifyRider(user.id); }, [user?.id]);
  // Notifications: ask once, hand this phone's token to the server.
  useEffect(() => { if (user?.id) void registerForPush(); }, [user?.id]);

  return (
    <NavigationContainer ref={navRef} theme={THEME}>
      <ServiceAreaProvider>
        <PushRouter />
        {/* Tabs stay mounted once opened; Back never switches tabs (as before). */}
        <Tabs.Navigator backBehavior="none" screenOptions={{ headerShown: false }} tabBar={(props) => <TabBar {...props} />}>
          {TABS.map((t) => <Tabs.Screen key={t.key} name={t.key} component={TAB_STACKS[t.key]} />)}
        </Tabs.Navigator>
      </ServiceAreaProvider>
    </NavigationContainer>
  );
}

function Gate() {
  const { user, loading } = useAuth();
  const [screen, setScreen] = useState<'login' | 'register' | 'forgot'>('login');
  const [resetEmail, setResetEmail] = useState('');
  // After a sign-up the Register screen was left selected, so signing out landed on Sign up instead of Sign in.
  const [seenUser, setSeenUser] = useState(user);
  if (user !== seenUser) { setSeenUser(user); if (user) setScreen('login'); }
  const insets = useSafeAreaInsets();

  // Permission onboarding shows once per device, after the first sign-in (null while the flag is being read).
  const [onboarded, setOnboarded] = useState<boolean | null>(null);
  useEffect(() => { void onboardingDone().then(setOnboarded); }, []);
  const finishOnboarding = useCallback(() => setOnboarded(true), []);

  // AnimatedSplash covers the screen while the session is restored.
  if (loading || (user && onboarded === null)) return <View style={{ flex: 1, backgroundColor: light.background, paddingTop: insets.top }} />;
  if (user && !onboarded) return <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: light.background }}><Onboarding onDone={finishOnboarding} /></View>;
  if (user) return <AuthedApp />;
  if (screen === 'forgot') return <ForgotPassword initialEmail={resetEmail} onBack={() => setScreen('login')} onRegister={() => setScreen('register')} />;
  return screen === 'login'
    ? <Login onGoRegister={() => setScreen('register')} onForgot={(email) => { setResetEmail(email); setScreen('forgot'); }} />
    : <Register onGoLogin={() => setScreen('login')} />;
}

function Splash() {
  const { loading } = useAuth();
  const [done, setDone] = useState(false);
  const finish = useCallback(() => setDone(true), []);
  return done ? null : <AnimatedSplash ready={!loading} onFinish={finish} />;
}

export default function App() {
  useEffect(() => {
    NativeStatusBar.setBarStyle('light-content');
    // The status bar background colour is Android-only; iOS shows the app's background through it.
    if (Platform.OS === 'android') NativeStatusBar.setBackgroundColor(colors.bg);
  }, []);

  return (
    <SafeAreaProvider>
      {/* Last resort: if the providers or the gate themselves fail, show a retry instead of a closed app. */}
      <ErrorBoundary context="root" fallback={(p) => <RootErrorFallback {...p} />}>
        <AuthProvider>
          {/* Saved server data (Home, routes) survives restarts, so screens draw at once and refresh in the background. */}
          <QueryProvider>
            <StatusBar style="light" />
            <Gate />
            <Splash />
          </QueryProvider>
        </AuthProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}
