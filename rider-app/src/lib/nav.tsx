import { createContext, useCallback, useContext, useMemo } from 'react';
import { CommonActions, StackActions, useNavigation, useNavigationState, useRoute, type NavigationProp, type ParamListBase } from '@react-navigation/native';

export type TabName = 'home' | 'history' | 'reports' | 'account';

/**
 * Every screen and the parameters it needs. `navigate('AddStops', { name })` without its date is a compile error, and
 * ScreenRouter (App.tsx) gets each screen's params already typed. To add a screen: add it here and in SCREEN_NAMES below,
 * then add a `case` in ScreenRouter.
 */
export type ScreenParams = {
  Dashboard: undefined;
  RouteMapScreen: { reveal?: boolean; routeId?: string } | undefined;
  NewRoute: { date?: string } | undefined;
  /** A finished route's summary, from History. */
  RouteDetail: { id: string };
  AddStops: { name: string; date: string; routeId?: string };
  RoutePreview: { name?: string; date?: string; ids?: string[]; routeId?: string } | undefined;
  LiveNavigation: undefined;
  DeliveryDetail: { id: string; step?: 'proof' | 'fail' };
  RouteComplete: { routeId: string };
  AreaPicker: { routeId: string };
  History: undefined;
  Reports: undefined;
  SubscriptionScreen: undefined;
  /** `toHome`: after a purchase go to Home instead of back to the screen that opened the paywall; `retryDate`: send that day's refused stops again. */
  Paywall: { toHome?: boolean; retryDate?: string } | undefined;
  Account: undefined;
};
export type ScreenName = keyof ScreenParams;
/** Every screen name, checked against ScreenParams in both directions: a missing or extra screen is a compile error. */
export const SCREEN_NAMES = Object.keys({
  Dashboard: true, RouteMapScreen: true, NewRoute: true, RouteDetail: true, AddStops: true, RoutePreview: true, LiveNavigation: true,
  DeliveryDetail: true, RouteComplete: true, AreaPicker: true, History: true, Reports: true, SubscriptionScreen: true, Paywall: true, Account: true,
} satisfies Record<ScreenName, true>) as ScreenName[];
/** The arguments after the screen name: required when the screen has required params, optional when it has none. */
type ParamsArg<K extends ScreenName> = undefined extends ScreenParams[K] ? [params?: ScreenParams[K]] : [params: ScreenParams[K]];
/** The screen on top of a stack; checking `name` narrows `params` to that screen's type. */
export type CurrentRoute = { [K in ScreenName]: { name: K; params: ScreenParams[K] } }[ScreenName];

export const TAB_ROOTS: Record<TabName, ScreenName> = { home: 'Dashboard', history: 'History', reports: 'Reports', account: 'Account' };

/** Which tab a stack belongs to; provided by each tab's stack navigator in App.tsx. */
export const TabContext = createContext<TabName>('home');

type NavContextValue = {
  tab: TabName;
  current: CurrentRoute;
  canGoBack: boolean;
  switchTab: (tab: TabName) => void;
  navigate: <K extends ScreenName>(name: K, ...params: ParamsArg<K>) => void;
  goBack: () => void;
  /** Takes a tab back to its first screen. */
  resetTab: (tab: TabName) => void;
  /** Replaces the current tab's history with its root plus this screen, so Back skips the flow that led here. */
  resetTo: <K extends ScreenName>(name: K, ...params: ParamsArg<K>) => void;
};

type TabsState = { routes: readonly { name: string; state?: { key?: string; index?: number } }[] };

/** Pops a tab's stack back to its first screen, given the tab navigator's dispatch and state. */
export function popTabToTop(dispatch: NavigationProp<ParamListBase>['dispatch'], tabs: TabsState, tab: TabName) {
  const stack = tabs.routes.find((r) => r.name === tab)?.state;
  if (stack?.key && (stack.index ?? 0) > 0) dispatch({ ...StackActions.popToTop(), target: stack.key });
}

/**
 * The app's navigation API, on top of React Navigation: every tab is a native stack, so screens under the top one stay
 * mounted (going back shows them as they were) and each tab keeps its own history. Same calls as the earlier
 * hand-written navigator, so screens did not change.
 */
export function useNav(): NavContextValue {
  const navigation = useNavigation<NavigationProp<ParamListBase>>();
  const route = useRoute();
  const tab = useContext(TabContext);
  const canGoBack = useNavigationState((state) => state.index > 0);

  const tabNav = useCallback(() => navigation.getParent<NavigationProp<ParamListBase>>(), [navigation]);
  const switchTab = useCallback((next: TabName) => tabNav()?.navigate(next), [tabNav]);
  const resetTab = useCallback((t: TabName) => {
    const parent = tabNav();
    if (parent) popTabToTop(parent.dispatch, parent.getState(), t);
  }, [tabNav]);
  // Always a new screen on top, like before (the same screen may be open twice, e.g. two stops' details).
  const navigate = useCallback(<K extends ScreenName>(name: K, ...params: ParamsArg<K>) => navigation.dispatch(StackActions.push(name, params[0] as object | undefined)), [navigation]);
  const goBack = useCallback(() => { if (navigation.canGoBack()) navigation.goBack(); }, [navigation]);
  const resetTo = useCallback(<K extends ScreenName>(name: K, ...params: ParamsArg<K>) => {
    navigation.dispatch(CommonActions.reset({ index: 1, routes: [{ name: TAB_ROOTS[tab] }, { name, params: params[0] as object | undefined }] }));
  }, [navigation, tab]);

  // React Navigation does not know our screens; the typed navigate/resetTo above are what keep these params right.
  const current = useMemo(() => ({ name: route.name, params: route.params }) as CurrentRoute, [route.name, route.params]);

  return useMemo<NavContextValue>(() => ({
    tab, current, canGoBack, switchTab, navigate, goBack, resetTab, resetTo,
  }), [tab, current, canGoBack, switchTab, navigate, goBack, resetTab, resetTo]);
}
