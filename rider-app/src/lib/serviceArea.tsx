import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { ActivityIndicator, Alert, AppState, Keyboard, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AppTextInput } from '../components/AppTextInput';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';
import { get, put, ApiRequestError } from './api';
import { getRouteOrigin, TEST_LOCATION } from './location';
import { useAuth } from './auth';
import type { ServiceArea, User } from './types';
import { areaHistoryKey, areaKey, parseAreaHistory, rememberAreas, samePoint } from './areaHistory';
import { newPlaceSession, pickPlace, searchPlaces, type PlaceSuggestion } from './places';
import { light as c, lightRadius as lr } from './theme';
import { LightButton } from '../components/LightKit';
import ConfirmMap from '../components/scan/ConfirmMap';

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const SAME_CITY_KM = 35;
const lastCheckKey = (userId: string) => `dp_area_check_${userId}`;

type Detected = Omit<ServiceArea, 'source' | 'confirmedAt'>;
type Prompt = { detected: Detected; point: { latitude: number; longitude: number } };
type ServiceAreaContextValue = { checkNow: () => Promise<void>; openPicker: () => Promise<void>; history: ServiceArea[] };

const ServiceAreaContext = createContext<ServiceAreaContextValue>({ checkNow: async () => {}, openPicker: async () => {}, history: [] });
export const useServiceArea = () => useContext(ServiceAreaContext);

type Point = { latitude: number; longitude: number };
// Like Add stops' suggestions (P3.8): wait for a pause, and cancel a search a newer one replaces. Town and county names
// can be short, so this search starts at 2 characters.
const SEARCH_DELAY_MS = 500;

function distanceKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

const sameCity = (a: Detected, b: ServiceArea | null) => !!b && a.countryCode === b.countryCode
  && (a.city.toLowerCase() === b.city.toLowerCase() || distanceKm(a, b) < SAME_CITY_KM);

async function currentPoint(askPermission: boolean) {
  if (TEST_LOCATION) return TEST_LOCATION;
  let permission = await Location.getForegroundPermissionsAsync();
  if (!permission.granted && askPermission && permission.canAskAgain) permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) return null;
  const recent = await Location.getLastKnownPositionAsync({ maxAge: 10 * 60 * 1000 });
  const fix = recent || await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  return { latitude: fix.coords.latitude, longitude: fix.coords.longitude };
}

/**
 * Checks where the rider is on launch and every 6 hours. When they are in a different city
 * from their saved one, it asks before switching, because address lookups are scoped to it.
 */
function useKeyboardHeight(active: boolean) {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillChangeFrame' : 'keyboardDidShow', (e) => setHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setHeight(0));
    return () => { show.remove(); hide.remove(); };
  }, [active]);
  return active ? height : 0;
}

export function ServiceAreaProvider({ children }: { children: ReactNode }) {
  const { user, refreshProfile } = useAuth();
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [saving, setSaving] = useState(false);
  // "Other area": the rider picks the area themselves (design_pref "Choose delivery area").
  const [choosing, setChoosing] = useState(false);
  const [historyState, setHistoryState] = useState<{ userId: string; areas: ServiceArea[] } | null>(null);
  const history = useMemo(() => historyState && historyState.userId === user?.id ? historyState.areas : [], [historyState, user?.id]);
  // True when the picker was opened from Account > Delivery area (not from the "You're in ..." prompt): the saved area
  // is then the starting choice, and closing the picker closes the sheet instead of falling back to that prompt.
  const [fromAccount, setFromAccount] = useState(false);
  const running = useRef(false);
  const choosingRef = useRef(false);
  useEffect(() => { choosingRef.current = choosing; }, [choosing]);
  // A Modal sits outside the screen's keyboard handling, so the keyboard used to cover the sheet while the rider searched.
  const keyboardHeight = useKeyboardHeight(!!prompt || choosing);
  const userRef = useRef(user);
  useEffect(() => { userRef.current = user; }, [user]);

  useEffect(() => {
    if (!user?.id) return;
    let alive = true;
    const id = user.id;
    AsyncStorage.getItem(areaHistoryKey(id)).then((raw) => {
      if (alive) setHistoryState((old) => old?.userId === id ? old : { userId: id, areas: parseAreaHistory(raw) });
    }).catch(() => {});
    return () => { alive = false; };
  }, [user?.id]);

  const markChecked = useCallback(async () => {
    if (userRef.current) await AsyncStorage.setItem(lastCheckKey(userRef.current.id), String(Date.now())).catch(() => {});
  }, []);

  const runCheck = useCallback(async (manual: boolean) => {
    const rider = userRef.current;
    if (!rider || running.current || choosingRef.current) return;
    if (!manual) {
      const last = Number(await AsyncStorage.getItem(lastCheckKey(rider.id)).catch(() => null)) || 0;
      if (Date.now() - last < CHECK_EVERY_MS) return;
    }
    running.current = true;
    try {
      const point = await currentPoint(true);
      if (!point) {
        if (manual) Alert.alert('Location is off', 'Allow location access to detect your city, or type your city below.');
        return;
      }
      const { data: detected } = await get<Detected>('/rider/service-area/detect', point);
      if (sameCity(detected, rider.serviceArea)) {
        await markChecked();
        if (manual) Alert.alert('All set', `You're delivering in ${detected.city}, ${detected.country}.`);
        return;
      }
      if (!choosingRef.current && userRef.current?.id === rider.id) setPrompt({ detected, point });
    } catch (err) {
      // A failed background check retries on the next launch; only a manual check reports it.
      if (manual) Alert.alert('Could not detect your city', err instanceof ApiRequestError ? err.message : 'Check your connection and try again.');
    } finally {
      running.current = false;
    }
  }, [markChecked]);

  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    // On launch (after the first screen has loaded) and whenever the app comes back to the foreground; each check is
    // skipped within CHECK_EVERY_MS of the last one. No timer while the app is open: it woke the GPS every 15 minutes.
    const first = setTimeout(() => { void runCheck(false); }, 1500);
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') void runCheck(false); });
    return () => { clearTimeout(first); sub.remove(); };
  }, [userId, runCheck]);

  // Saves the area at `point` (the server works out the town from it).
  const saveArea = async (point: Point) => {
    setSaving(true);
    try {
      const rider = userRef.current;
      if (!rider) return;
      // Persist the old area before the server replaces it. Keep the history scoped to this rider.
      const key = areaHistoryKey(rider.id);
      const previous = rememberAreas(parseAreaHistory(await AsyncStorage.getItem(key)), rider.serviceArea);
      await AsyncStorage.setItem(key, JSON.stringify(previous));
      const { data: updated } = await put<User>('/rider/service-area', point);
      const next = rememberAreas(previous, updated.serviceArea);
      setHistoryState({ userId: rider.id, areas: next });
      // The previous area is already on disk even if recording the new one fails.
      await AsyncStorage.setItem(key, JSON.stringify(next)).catch(() => {});
      await refreshProfile();
      await markChecked();
      setChoosing(false);
      setFromAccount(false);
      setPrompt(null);
    } catch (err) {
      Alert.alert('Could not switch area', err instanceof ApiRequestError ? err.message : 'Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };
  const accept = () => { if (prompt) void saveArea(prompt.point); };

  const decline = async () => {
    await markChecked();
    setChoosing(false);
    setFromAccount(false);
    setPrompt(null);
  };

  // Backdrop tap / Android back. A picker opened from Account just closes; one opened from the "You're in ..." prompt
  // goes back to that prompt, as before.
  const dismiss = () => {
    if (saving) return;
    if (!choosing) { void decline(); return; }
    if (fromAccount) { setChoosing(false); setFromAccount(false); setPrompt(null); return; }
    setChoosing(false);
  };

  // Account > Delivery area: the same location sheet as at first launch, opened on "Choose delivery area" (it asks for
  // location access when it was not given yet; without it the saved area is the starting point).
  const openPicker = useCallback(async () => {
    const rider = userRef.current;
    if (!rider) return;
    choosingRef.current = true;
    // Open immediately. The current GPS is fetched only when its row is selected.
    setPrompt(null);
    setFromAccount(true);
    setChoosing(true);
  }, []);

  const value = useMemo(() => ({ checkNow: () => runCheck(true), openPicker, history }), [runCheck, openPicker, history]);
  const current = user?.serviceArea;

  return (
    <ServiceAreaContext.Provider value={value}>
      {children}
      {/* design_pref "Location sheet · B Map-led", then "Choose delivery area" for Other area */}
      <Modal visible={!!prompt || choosing} transparent animationType="fade" onRequestClose={dismiss} statusBarTranslucent>
        <View style={[s.backdrop, { paddingBottom: keyboardHeight }]}>
          <Pressable accessibilityRole="button" style={StyleSheet.absoluteFill} onPress={dismiss} accessibilityLabel="Close" />
          {prompt && !choosing ? (
            <View style={s.sheet}>
              <View style={s.grabber} />
              <View style={s.map}>
                <ConfirmMap point={prompt.point} fallback={null} style={{ flex: 1 }} />
                <View style={s.badge}><Text style={s.badgeText}>NEW LOCATION DETECTED</Text></View>
              </View>
              <Text style={s.title}>You&apos;re in <Text style={{ color: c.link }}>{prompt.detected.city}</Text></Text>
              <Text style={s.body}>
                Continue today&apos;s deliveries here? Address search will focus on this area.
                {/* Not in the design: which area it replaces. */}
                {current ? ` (Now set to ${current.city}.)` : ''}
              </Text>
              <LightButton title={`Yes, deliver in ${prompt.detected.city}`} onPress={accept} loading={saving} />
              <View style={{ flexDirection: 'row', gap: 12, marginTop: 12 }}>
                <LightButton title="Other area" variant="outline" icon={<Ionicons name="search" size={20} color={c.text} />} onPress={() => setChoosing(true)} disabled={saving} style={{ flex: 1 }} />
                <Pressable accessibilityRole="button" onPress={() => void decline()} disabled={saving} style={({ pressed }) => [s.notNow, pressed && { opacity: 0.85 }]}>
                  <Text style={s.notNowText}>Not now</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
          {choosing ? (
            <AreaPicker detected={prompt?.detected ?? null} point={prompt?.point ?? null} current={current ?? null} history={history} startOnSaved={fromAccount} saving={saving} onConfirm={(point) => void saveArea(point)} />
          ) : null}
        </View>
      </Modal>
    </ServiceAreaContext.Provider>
  );
}

type Choice = { key: string; point: Point; label: string };

/** Route-only picker: it never changes the account's active delivery area. */
export function RouteOriginPicker({ origin, onClose, onConfirm }: {
  origin: Point | null; onClose: () => void; onConfirm: (point: Point) => Promise<void>;
}) {
  const { user } = useAuth();
  const { history } = useServiceArea();
  const keyboardHeight = useKeyboardHeight(true);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const confirm = async (point: Point) => {
    setSaving(true);
    setSaveError('');
    try { await onConfirm(point); } catch (err) { setSaveError(err instanceof ApiRequestError ? err.message : 'Could not update the route. Try again.'); } finally { setSaving(false); }
  };
  const dismiss = () => { if (!saving) onClose(); };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={dismiss} statusBarTranslucent>
      <View style={[s.backdrop, { paddingBottom: keyboardHeight }]}>
        <Pressable accessibilityRole="button" style={StyleSheet.absoluteFill} onPress={dismiss} accessibilityLabel="Close" />
        <AreaPicker current={user?.serviceArea ?? null} history={history} detected={null} point={null}
          startOnSaved={false} origin={origin} routeMode saving={saving} saveError={saveError} onConfirm={(point) => void confirm(point)} />
      </View>
    </Modal>
  );
}

/** Shared location selector for account delivery area and a route's independent start point. */
function AreaPicker({ detected, point, current, history, startOnSaved, origin = null, routeMode = false, saving, saveError = '', onConfirm }: {
  detected: Detected | null; point: Point | null; current: ServiceArea | null; history: ServiceArea[];
  startOnSaved: boolean; origin?: Point | null; routeMode?: boolean; saving: boolean; saveError?: string; onConfirm: (point: Point) => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [error, setError] = useState('');
  const [gpsLabel, setGpsLabel] = useState(detected?.city || 'Use GPS');
  const [picked, setPicked] = useState<Choice | null>(() => {
    if (routeMode && origin) return { key: current && samePoint(current, origin) ? 'saved' : 'origin', point: origin, label: 'Existing start location' };
    if (startOnSaved && current) return { key: 'saved', point: current, label: current.city };
    return point ? { key: 'here', point, label: detected?.city || 'Current location' } : null;
  });
  const placeSession = useRef(newPlaceSession());
  const q = query.trim();
  const near = current || origin || point;
  useEffect(() => {
    if (q.length < 2) return;
    const cancel = new AbortController();
    const live = () => !cancel.signal.aborted;
    const timer = setTimeout(() => {
      setSearching(true);
      searchPlaces(q, placeSession.current, near, cancel.signal)
        .then((found) => { if (live()) setResults(found); })
        .catch(() => { if (live()) setResults([]); })
        .finally(() => { if (live()) setSearching(false); });
    }, SEARCH_DELAY_MS);
    // The text changed: the old search is dropped, and its results do not stay under the new text.
    return () => { clearTimeout(timer); cancel.abort(); setResults([]); setSearching(false); };
  }, [q, near]);

  const choose = async (key: string, label: string, at: Point | PlaceSuggestion | null) => {
    if (saving || resolving) return;
    setError('');
    if (at && !('placeId' in at)) { setPicked({ key, point: at, label }); return; }
    setResolving(true);
    try {
      if (!at) {
        const fix = await getRouteOrigin();
        if (!fix) { setError('Could not get your location. Check location permissions or choose a saved place.'); return; }
        // Settings displays the detected city; the route picker needs the exact GPS fix.
        if (!routeMode) {
          const { data: area } = await get<Detected>('/rider/service-area/detect', fix);
          setGpsLabel(area.city);
        }
        setPicked({ key, point: fix, label });
      } else {
        const found = await pickPlace(at, placeSession.current);
        if (!found) { setError('Could not find this location. Try another result.'); return; }
        setPicked({ key, point: found, label: found.label });
        setQuery('');
      }
    } catch {
      setError('Could not find this location. Try again.');
    } finally {
      setResolving(false);
      if (at) placeSession.current = newPlaceSession();
    }
  };

  const row = (key: string, icon: ComponentProps<typeof Ionicons>['name'], title: string, sub: string | null, at: Point | PlaceSuggestion | null, first = false) => {
    const on = picked?.key === key;
    return (
      <Pressable key={key} disabled={saving || resolving} onPress={() => void choose(key, title, at)}
        style={({ pressed }) => [s.row, !first && s.rowDivider, pressed && { opacity: 0.7 }]} accessibilityRole="radio" accessibilityState={{ selected: on, disabled: saving || resolving }}>
        <View style={[s.rowIcon, key === 'here' && { backgroundColor: c.linkBg }]}>
          <Ionicons name={icon} size={20} color={key === 'here' ? c.link : c.textLabel} />
        </View>
        <View style={{ flex: 1, marginLeft: 14 }}>
          <Text style={s.rowTitle} numberOfLines={2}>{title}</Text>
          {sub ? <Text style={s.rowSub} numberOfLines={1}>{sub}</Text> : null}
        </View>
        {on ? <Ionicons name="checkmark" size={24} color={c.link} /> : null}
      </Pressable>
    );
  };
  const recent = history.filter((area) => !current || areaKey(area) !== areaKey(current));
  const shown = q.length >= 2 ? results : [];
  const customPicked = picked?.key.startsWith('search:') ? picked : null;
  return (
    <View style={[s.sheet, { paddingBottom: 16 }]}>
      <View style={s.grabber} />
      <Text style={[s.title, { marginTop: 0 }]}>{routeMode ? 'Update start location' : 'Choose delivery area'}</Text>
      <View style={s.search}>
        <Ionicons name="search" size={20} color={c.textSecondary} />
        <AppTextInput value={query} onChangeText={setQuery} editable={!saving && !resolving} placeholder={routeMode ? 'Search address or Eircode' : 'Search town, county or Eircode area'} placeholderTextColor={c.placeholder}
          style={s.searchInput} autoCorrect={false} returnKeyType="search" />
        {searching || resolving ? <ActivityIndicator size="small" color={c.textSecondary} /> : query ? (
          <Pressable accessibilityRole="button" onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear"><Ionicons name="close-circle" size={20} color={c.placeholder} /></Pressable>
        ) : null}
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" style={{ marginTop: 8, flexGrow: 0 }}>
        {row('here', 'navigate-outline', 'Use current location', gpsLabel, null, true)}
        {current ? row('saved', 'location-outline', current.city, routeMode ? 'Delivery area from settings' : 'Current area', current) : null}
        {routeMode && origin && !samePoint(current, origin) ? row('origin', 'flag-outline', 'Existing start location', null, origin) : null}
        {recent.map((area) => row(`recent:${areaKey(area)}`, 'time-outline', area.city, area.country || 'Saved area', area))}
        {customPicked && !q ? row(customPicked.key, 'location-outline', customPicked.label, 'Selected location', customPicked.point) : null}
        {shown.map((sug) => row(`search:${sug.placeId || `${sug.label}:${sug.latitude}:${sug.longitude}`}`, 'location-outline', sug.label, null, sug))}
        {q.length >= 2 && !searching && !shown.length ? <Text style={[s.rowSub, { paddingVertical: 14 }]}>No places found for “{q}”. Try a town or Eircode.</Text> : null}
      </ScrollView>
      {error || saveError ? <Text style={[s.rowSub, { color: c.danger }]}>{error || saveError}</Text> : null}
      <View style={s.footer}>
        <LightButton title={routeMode ? 'Update location & optimise' : 'Confirm area'} onPress={() => { if (picked) onConfirm({ latitude: picked.point.latitude, longitude: picked.point.longitude }); }} loading={saving} disabled={!picked || resolving || saving} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(24,24,27,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 24, paddingTop: 10, paddingBottom: 28, maxHeight: '88%' },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: c.track, marginBottom: 20 },
  map: { height: 168, borderRadius: 20, overflow: 'hidden' },
  badge: { position: 'absolute', top: 12, left: 12, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: c.surface },
  badgeText: { color: c.text, fontSize: 12, fontWeight: '700', letterSpacing: 1.2 },
  title: { color: c.text, fontSize: 24, fontWeight: '800', letterSpacing: -0.3, marginTop: 22 },
  body: { color: c.textSecondary, fontSize: 16, lineHeight: 23, marginTop: 8, marginBottom: 24 },
  notNow: { flex: 1, minHeight: 56, borderRadius: 16, backgroundColor: c.soft, alignItems: 'center', justifyContent: 'center' },
  notNowText: { color: c.textLabel, fontSize: 16, fontWeight: '600' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 16, borderRadius: lr.field, backgroundColor: c.soft, marginTop: 18 },
  searchInput: { flex: 1, color: c.text, fontSize: 16, paddingVertical: 12 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14 },
  rowDivider: { borderTopWidth: 1, borderTopColor: c.border },
  rowIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: c.soft, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { color: c.text, fontSize: 17, fontWeight: '500' },
  rowSub: { color: c.textSecondary, fontSize: 14, marginTop: 2 },
  footer: { marginTop: 16, paddingTop: 12, borderTopWidth: 1, borderTopColor: c.border },
});
