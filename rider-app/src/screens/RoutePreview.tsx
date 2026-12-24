import { formatKm, usePrefs } from '../lib/prefs';
import { memo, useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { Screen } from '../components/Kit';
import { type McName } from '../components/Premium';
import { LightButton, LightError } from '../components/LightKit';
import { errorText, get, post, put, patch, del, ApiRequestError } from '../lib/api';
import { queryClient } from '../lib/query';
import { AppTextInput } from '../components/AppTextInput';
import { StopNote } from '../components/StopLines';
import { fetchRoute } from '../lib/v2api';
import { getRouteOrigin } from '../lib/location';
import { RouteOriginPicker } from '../lib/serviceArea';
import { dayLabel, formatMinutes, stopCardText } from '../lib/format';
import { STATUS as STOP_STATUS } from './DeliveryDetail';
import { forgetRouteName } from '../lib/routeNames';
import type { Delivery, Route, RoutePreference } from '../lib/types';
import { useAuth } from '../lib/auth';
import { useFocusEffect } from '../lib/useFocusEffect';
import { useNav } from '../lib/nav';
import { light as c, lightRadius as lr } from '../lib/theme';

export const ROUTE_TYPES: { key: RoutePreference; title: string; text: string; icon: McName }[] = [
  { key: 'smart', title: 'Smartest', text: 'Least total driving time. Stops at the same address are done together.', icon: 'lightbulb-on-outline' },
  { key: 'nearest_first', title: 'Nearest first', text: 'Always drive to the closest stop next.', icon: 'map-marker-radius-outline' },
  { key: 'shortest', title: 'Most efficient', text: 'The shortest total distance for the whole route.', icon: 'chart-timeline-variant' },
];

/**
 * Review stops, two ways in:
 * - Step 3 of Add route (`name`, `date`, `ids`): check the stops, choose how they are ordered, then plan the route.
 * - A planned, running or finished route from Home (`routeId`): its stops in route order with their status, its distance
 *   and time, and Preview route opens its map (where it is started or navigated). Tapping a stop opens it.
 */
export default function RoutePreview({ name, date, ids, routeId }: { name?: string; date?: string; ids?: string[]; routeId?: string }) {
  const { goBack, navigate, resetTo } = useNav();
  const { user } = useAuth();
  const [stops, setStops] = useState<Delivery[] | null>(null);
  const [preference, setPreference] = useState<RoutePreference>(user?.routePreference || 'nearest_first');
  const [planning, setPlanning] = useState(false);
  const [error, setError] = useState('');
  const [types, setTypes] = useState(false);
  // Existing route: it changes id when it is planned again with another route type.
  const [currentId, setCurrentId] = useState(routeId);
  const [route, setRoute] = useState<Route | null>(null);
  const [reordering, setReordering] = useState(false);
  const [choosingOrigin, setChoosingOrigin] = useState(false);
  // Driving time on the road, without the minutes the plan adds for each stop: the number the rider compares with a map app.
  const [drive, setDrive] = useState<{ route: Route; min: number } | null>(null);
  const existing = !!routeId;
  const { units } = usePrefs();
  // A planned route is loaded light, without notes: they come separately, and the list works without them.
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState('');
  const [draftName, setDraftName] = useState(name);

  const openStop = useCallback((d: Delivery) => navigate('DeliveryDetail', { id: d.id }), [navigate]);
  const showRoute = (r: Route) => { setRoute(r); setStops(r.stops.map((stop) => stop.delivery)); setPreference(r.preference); };

  useFocusEffect(useCallback(() => {
    if (!currentId) return;
    fetchRoute(currentId)
      .then((r) => { showRoute(r); setError(''); })
      .catch((err) => { setError(err instanceof ApiRequestError ? err.message : 'Could not load this route'); setStops((list) => list ?? []); });
  }, [currentId]));

  useFocusEffect(useCallback(() => {
    if (!currentId) return;
    get<Route>(`/routes/${currentId}`)
      .then(({ data }) => setNotes(Object.fromEntries(data.stops.flatMap(({ delivery: d }) => (d.note ? [[d.id, d.note]] : [])))))
      .catch(() => {});
  }, [currentId]));

  useFocusEffect(useCallback(() => {
    if (existing || !ids || !date) return;
    const wanted = new Set(ids);
    (async () => {
      try {
        const all: Delivery[] = [];
        for (let page = 1; page <= 3; page++) {
          const res = await get<Delivery[]>('/deliveries', { status: 'pending', date, limit: 100, page, sort: 'recent' });
          all.push(...res.data);
          if (!res.meta || page >= res.meta.pages) break;
        }
        const byId = new Map(all.map((d) => [d.id, d]));
        setStops(ids.flatMap((id) => (wanted.has(id) && byId.get(id) ? [byId.get(id)!] : [])));
      } catch (err) {
        setError(err instanceof ApiRequestError ? err.message : 'Could not load your stops');
        setStops([]);
      }
    })();
  }, [existing, ids, date]));

  useEffect(() => {
    if (!route || route.status === 'completed' || !route.stops.length) return;
    let live = true;
    const show = (min: number) => { if (live) setDrive({ route, min }); };
    get<{ durationMin: number | null }>(`/v2/routes/${route.id}/geometry`)
      .then(({ data }) => show(data.durationMin ?? plannedDriveMin(route)))
      .catch(() => show(plannedDriveMin(route)));
    return () => { live = false; };
  }, [route]);

  // Existing planned route, another route type picked: plan the same stops again that way (the route is replaced).
  const replan = async (key: RoutePreference) => {
    if (!route) return;
    setReordering(true);
    setError('');
    try {
      const origin = route.origin ?? await getRouteOrigin();
      const open = route.stops.filter((stop) => stop.delivery.status === 'pending').map((stop) => stop.delivery.id);
      const built = await post<Route>('/routes/build', { name: route.name, date: route.serviceDate, preference: key, deliveryIds: open, ...(origin ? { origin } : {}) });
      showRoute(built.data);
      setCurrentId(built.data.id);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not re-plan the route. Check your connection and try again.');
    } finally {
      setReordering(false);
    }
  };

  // The same route type again (e.g. after moving stops by hand), or a running route: re-order the open stops from the route's start.
  const reorder = async () => {
    if (!route) return;
    setReordering(true);
    setError('');
    try {
      const origin = route.origin ?? await getRouteOrigin();
      showRoute((await post<Route>(`/routes/${route.id}/optimize`, origin ? { origin } : {})).data);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not optimise the route');
    } finally {
      setReordering(false);
    }
  };

  // Change the selected route in place, never rebuild it or modify other routes or account settings.
  const updateOrigin = async (origin: NonNullable<Route['origin']>) => {
    if (!route || reordering) return;
    setReordering(true);
    setError('');
    try {
      const { data } = await post<Route>(`/routes/${route.id}/optimize`, { origin });
      showRoute(data);
      refreshLists();
      setChoosingOrigin(false);
    } finally {
      setReordering(false);
    }
  };

  // One tap: the route starts where the rider is now, and its stops are put in the best order from there.
  const startFromHere = async () => {
    if (!route || reordering) return;
    setReordering(true);
    setError('');
    try {
      const here = await getRouteOrigin();
      if (!here) { setError('Could not get your location. Turn on location for this app, or choose a start location.'); return; }
      showRoute((await post<Route>(`/routes/${route.id}/optimize`, { origin: here })).data);
      refreshLists();
    } catch (err) {
      setError(errorText(err, 'Could not optimise the route. Check your connection and try again.'));
    } finally {
      setReordering(false);
    }
  };

  const refreshLists = () => { void queryClient.invalidateQueries({ queryKey: ['home'] }); void queryClient.invalidateQueries({ queryKey: ['route'] }); };
  const isOpen = (d: Delivery) => d.status === 'pending' || d.status === 'in_progress';

  // Move a stop one place up or down among the stops that are still open. Planned routes save the new order at once.
  const move = async (index: number, dir: -1 | 1) => {
    if (!stops || reordering) return;
    let target = index + dir;
    while (target >= 0 && target < stops.length && !isOpen(stops[target])) target += dir;
    if (target < 0 || target >= stops.length || !isOpen(stops[index])) return;
    const next = [...stops];
    [next[index], next[target]] = [next[target], next[index]];
    setStops(next);
    if (!existing || !currentId) return;
    setReordering(true);
    setError('');
    try {
      showRoute((await put<Route>(`/v2/routes/${currentId}/order`, { deliveryIds: next.filter(isOpen).map((d) => d.id) })).data);
      refreshLists();
    } catch (err) {
      setStops(stops);
      setError(err instanceof ApiRequestError ? err.message : 'Could not save the new order. Check your connection and try again.');
    } finally {
      setReordering(false);
    }
  };

  const saveName = async () => {
    const value = newName.trim();
    if (!value) return;
    setRenaming(false);
    if (existing && currentId) {
      try {
        showRoute((await patch<Route>(`/v2/routes/${currentId}`, { name: value })).data);
        refreshLists();
      } catch (err) {
        setError(err instanceof ApiRequestError ? err.message : 'Could not rename the route');
      }
    } else setDraftName(value);
  };

  const askDelete = () => {
    if (!currentId) return;
    Alert.alert('Delete this route?', 'The stops stay in your list for that day. You can plan a new route with them.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete route', style: 'destructive', onPress: async () => {
        try {
          await del(`/v2/routes/${currentId}`);
          refreshLists();
          resetTo('Dashboard');
        } catch (err) {
          setError(err instanceof ApiRequestError ? err.message : 'Could not delete the route');
        }
      } },
    ]);
  };

  const plan = async () => {
    if (!name || !date) return;
    if (!stops?.length) return;
    setPlanning(true);
    setError('');
    try {
      const origin = await getRouteOrigin();
      const built = await post<Route>('/routes/build', { name: draftName || name, date, preference, deliveryIds: stops.map((d) => d.id), ...(origin ? { origin } : {}) });
      void forgetRouteName(date);
      // The map drops the numbered pins in route order. Back from there returns Home, not to this form.
      resetTo('RouteMapScreen', { reveal: true, routeId: built.data.id });
    } catch (err) {
      setError(err instanceof ApiRequestError
        ? err.code === 'ROUTE_ACTIVE' ? 'Finish your current route first. Your new stops are saved and will be here.' : err.message
        : 'Could not plan the route. Check your connection and try again.');
    } finally {
      setPlanning(false);
    }
  };

  // Step 3 (draft): picking a type plans the route at once, so the order, distance and time show right away.
  const planNow = async (key: RoutePreference) => {
    if (!name || !date || !stops?.length || planning) return;
    setPlanning(true);
    setError('');
    try {
      const origin = await getRouteOrigin();
      const built = await post<Route>('/routes/build', { name: draftName || name, date, preference: key, deliveryIds: stops.map((d) => d.id), ...(origin ? { origin } : {}) });
      void forgetRouteName(date);
      resetTo('RoutePreview', { routeId: built.data.id });
    } catch (err) {
      setError(err instanceof ApiRequestError
        ? err.code === 'ROUTE_ACTIVE' ? 'Finish your current route first. Your new stops are saved and will be here.' : err.message
        : 'Could not optimise the route. Check your connection and try again.');
    } finally {
      setPlanning(false);
    }
  };

  const askDiscard = () => {
    Alert.alert('Delete this route?', 'The stops stay in your list for that day. You can plan a new route with them.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete route', style: 'destructive', onPress: () => { void forgetRouteName(date || ''); resetTo('Dashboard'); } },
    ]);
  };

  // Step 3 (draft): the stops are planned at once with the rider's default route type (Account > Default route type),
  // so Review stops opens already in order. Another type can still be chosen with Optimise route.
  const autoPlanned = useRef(false);
  useEffect(() => {
    if (existing || autoPlanned.current || !stops?.length || !name || !date) return;
    autoPlanned.current = true;
    void planNow(preference);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the stops have loaded
  }, [existing, stops]);

  if (!stops) return <Screen style={{ backgroundColor: c.background, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={c.ink} /></Screen>;

  const type = ROUTE_TYPES.find((t) => t.key === preference) || ROUTE_TYPES[0];
  const routeName = route?.name || draftName || name || 'Route';
  const routeDate = route?.serviceDate || date || '';
  const km = route && route.distanceKm > 0 ? formatKm(route.distanceKm, units) : units === 'mi' ? '— mi' : '— km';
  const finished = route?.status === 'completed';
  const time = !route ? '—' : finished ? formatMinutes(route.durationMin) : drive?.route === route ? (drive.min > 0 ? `${formatMinutes(Math.max(1, drive.min))} drive` : '—') : '…';
  const onOptimise = () => { if (route?.status === 'active') void reorder(); else setTypes(true); };
  const pickType = (key: RoutePreference) => {
    setTypes(false);
    if (existing) { void (key === preference ? reorder() : replan(key)); } else { setPreference(key); void planNow(key); }
  };

  // Rows only change with these, so the list redraws a row only when it must.
  const rowMode: RowMode = existing ? (finished ? 'open-finished' : 'open') : 'draft';

  return (
    <Screen style={{ backgroundColor: c.background }}>
      <StatusBar style={c.statusBar} />
      <FlashList
        data={stops}
        keyExtractor={(d) => d.id}
        extraData={[rowMode, reordering, notes]}
        contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 24, paddingBottom: 120 }}
        renderItem={({ item, index }) => <PreviewRow delivery={item} note={item.note || notes[item.id] || null} index={index} mode={rowMode} onOpen={openStop} onMove={move} />}
        ListHeaderComponent={<>
        <View style={s.header}>
          <Pressable accessibilityRole="button" onPress={goBack} hitSlop={12} accessibilityLabel="Back to Add stops">
            <Ionicons name="arrow-back" size={26} color={c.text} />
          </Pressable>
          <View style={{ flex: 1, marginLeft: 18 }}>
            <Text style={s.title}>Review stops</Text>
            {/* Before planning, distance and time aren't known yet. MISSING: see missing.md */}
            <Text style={s.stats}>{stops.length} stop{stops.length === 1 ? '' : 's'} · approx {km} · {time}</Text>
            {/* Not in the design; kept so the rider can see which route and day these stops go to. */}
            <Text style={s.context} numberOfLines={1}>{routeName}{routeDate ? ` · ${dayLabel(routeDate)}` : ''}{route ? ` · ${ROUTE_STATE[route.status]}` : ''}</Text>
          </View>
        </View>

        {finished ? <View style={[s.toolbar, { paddingBottom: 0 }]} /> : (
          <View style={s.toolbar}>
            <Text style={s.hint}>Use the arrows to reorder</Text>
            <Pressable accessibilityRole="button" onPress={onOptimise} disabled={reordering} hitSlop={8} style={s.optimise} accessibilityLabel={`Optimise route: ${type.title}`}>
              {reordering ? <ActivityIndicator size="small" color={c.link} /> : <Ionicons name="sparkles-outline" size={20} color={c.link} />}
              <Text style={s.link}>Optimise route</Text>
            </Pressable>
          </View>
        )}

        {route && !finished ? (
          <View style={[s.actions, { flexDirection: 'column', gap: 14 }]}>
            <LightButton title="Optimise from my location" variant="outline" icon={<Ionicons name="navigate-outline" size={20} color={c.text} />}
              onPress={() => void startFromHere()} disabled={reordering} />
            <Pressable accessibilityRole="button" accessibilityLabel="Update start location" disabled={reordering} hitSlop={8}
              onPress={() => setChoosingOrigin(true)} style={[s.action, { justifyContent: 'space-between' }]}>
              <View style={s.action}>
                <Ionicons name="location-outline" size={21} color={c.link} />
                <Text style={s.link}>Update start location</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={c.link} />
            </Pressable>
          </View>
        ) : null}
        {!finished ? (
          <View style={s.actions}>
            <Pressable accessibilityRole="button" onPress={() => { setNewName(routeName === 'Route' ? '' : routeName); setRenaming(true); }} hitSlop={8} style={s.action}>
              <Ionicons name="create-outline" size={20} color={c.link} /><Text style={s.link}>Rename</Text>
            </Pressable>
            {existing && route?.status === 'planned' ? (
              <Pressable accessibilityRole="button" onPress={() => navigate('AddStops', { name: routeName, date: routeDate, routeId: currentId })} hitSlop={8} style={s.action}>
                <Ionicons name="add-circle-outline" size={20} color={c.link} /><Text style={s.link}>Add stops</Text>
              </Pressable>
            ) : null}
            {!existing ? (
              <Pressable accessibilityRole="button" onPress={askDiscard} hitSlop={8} style={s.action}>
                <Ionicons name="trash-outline" size={20} color={c.danger} /><Text style={[s.link, { color: c.danger }]}>Delete route</Text>
              </Pressable>
            ) : null}
            {existing && route?.status === 'planned' ? (
              <Pressable accessibilityRole="button" onPress={askDelete} hitSlop={8} style={s.action}>
                <Ionicons name="trash-outline" size={20} color={c.danger} /><Text style={[s.link, { color: c.danger }]}>Delete route</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        </>}
        ListFooterComponent={<>
        {existing && !stops.length ? <Text style={{ color: c.textSecondary, fontSize: 15, marginTop: 16 }}>{route ? 'No stops on this route.' : 'Route not found. It may have been planned again as a new route.'}</Text> : null}
        <LightError text={error} />
        </>}
      />

      <View style={s.footer}>
        {existing ? (
          // The map is where a planned route is started and a running one is navigated.
          <LightButton title="Preview route" icon={<Ionicons name="map-outline" size={22} color={c.onInk} />}
            onPress={() => { if (currentId) navigate('RouteMapScreen', { routeId: currentId }); }} disabled={!route || reordering} />
        ) : (
          <LightButton title={planning ? 'Planning your route…' : 'Preview route'} icon={<Ionicons name="map-outline" size={22} color={c.onInk} />}
            onPress={() => void plan()} loading={planning} disabled={!stops.length} />
        )}
      </View>

      {choosingOrigin && route ? <RouteOriginPicker origin={route.origin} onClose={() => setChoosingOrigin(false)} onConfirm={updateOrigin} /> : null}

      <Modal visible={renaming} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setRenaming(false)}>
        <Pressable accessible={false} style={s.backdrop} onPress={() => setRenaming(false)}>
          <Pressable accessible={false} style={s.sheet} onPress={() => {}}>
            <View style={s.grabber} />
            <Text style={s.sheetTitle}>Rename route</Text>
            <AppTextInput value={newName} onChangeText={setNewName} placeholder="Route name" placeholderTextColor={c.placeholder} maxLength={80} autoFocus
              returnKeyType="done" onSubmitEditing={() => void saveName()} style={s.nameInput} />
            <LightButton title="Save name" onPress={() => void saveName()} disabled={!newName.trim()} />
          </Pressable>
        </Pressable>
      </Modal>

      {/* Not in the design: the route type the old screen showed, now behind "Optimise route". */}
      <Modal visible={types} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setTypes(false)}>
        <Pressable accessible={false} style={s.backdrop} onPress={() => setTypes(false)}>
          <Pressable accessible={false} style={s.sheet} onPress={() => {}}>
            <View style={s.grabber} />
            <Text style={s.sheetTitle}>Optimise route</Text>
            <Text style={s.sheetSub}>{existing ? 'Choose how the stops are ordered. The route is planned again that way.' : 'Choose how the stops are ordered when the route is planned.'}</Text>
            {ROUTE_TYPES.map((t) => {
              const on = preference === t.key;
              return (
                <Pressable accessibilityRole="button" key={t.key} onPress={() => pickType(t.key)} style={({ pressed }) => [s.type, on && s.typeOn, pressed && { opacity: 0.85 }]}>
                  <MaterialCommunityIcons name={t.icon} size={22} color={on ? c.link : c.text} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: c.text, fontWeight: '600', fontSize: 16 }}>{t.title}</Text>
                    <Text style={{ color: c.textSecondary, fontSize: 14, marginTop: 2, lineHeight: 19 }}>{t.text}</Text>
                  </View>
                  <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={22} color={on ? c.link : c.placeholder} />
                </Pressable>
              );
            })}
          </Pressable>
        </Pressable>
      </Modal>
    </Screen>
  );
}

/** The planned legs added up, for when the road time cannot be loaded. Each leg is in whole minutes, so short hops count little. */
const plannedDriveMin = (route: Route) => route.stops.reduce((sum, stop) => sum + (stop.delivery.status === 'pending' || stop.delivery.status === 'in_progress' ? stop.legDurationMin : 0), 0);

type Tag = { text: string; fg: string; bg: string; icon: ComponentProps<typeof Ionicons>['name'] };

const ROUTE_STATE: Record<Route['status'], string> = { planned: 'Planned', active: 'In progress', completed: 'Completed' };

/** "Location not verified" for a stop not pinned exactly yet (it is looked up when the route is planned). */
// draft: stops being reviewed before planning; open: an existing route (rows open the stop); open-finished: also finished.
type RowMode = 'draft' | 'open' | 'open-finished';

/** One stop of the review list. Memoised: it redraws only when its stop, number or mode changes. */
const PreviewRow = memo(function PreviewRow({ delivery: d, note, index: i, mode, onOpen, onMove }: { delivery: Delivery; note: string | null; index: number; mode: RowMode; onOpen: (d: Delivery) => void; onMove: (index: number, dir: -1 | 1) => void }) {
  const { title, address } = stopCardText(d);
  const tag = d.status === 'pending' ? locationTag(d) : statusTag(d);
  return (
    <Pressable accessibilityRole="button" disabled={mode === 'draft'} onPress={() => onOpen(d)} style={({ pressed }) => [s.row, i > 0 && s.divider, pressed && { opacity: 0.7 }]}>
      <View style={s.badge}><Text style={{ color: c.text, fontWeight: '600', fontSize: 16 }}>{i + 1}</Text></View>
      <View style={{ flex: 1, marginLeft: 14, marginRight: 8 }}>
        <Text style={s.code} numberOfLines={address ? 1 : 2}>{title}</Text>
        {address ? <Text style={s.address} numberOfLines={3}>{address}</Text> : null}
        <StopNote note={note} />
        {tag ? (
          <View style={[s.tag, { backgroundColor: tag.bg }]}>
            <Ionicons name={tag.icon} size={16} color={tag.fg} />
            <Text style={{ color: tag.fg, fontSize: 14, fontWeight: '500' }}>{tag.text}</Text>
          </View>
        ) : null}
      </View>
      {mode === 'open-finished'
        ? <Ionicons name="chevron-forward" size={20} color={c.placeholder} style={{ marginTop: 2 }} />
        : d.status === 'pending' || d.status === 'in_progress' ? (
          <View style={{ alignItems: 'center' }}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Move stop ${i + 1} up`} onPress={() => onMove(i, -1)} hitSlop={8}><Ionicons name="chevron-up" size={24} color={c.text} /></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`Move stop ${i + 1} down`} onPress={() => onMove(i, 1)} hitSlop={8}><Ionicons name="chevron-down" size={24} color={c.text} /></Pressable>
          </View>
        ) : null}
    </Pressable>
  );
});

function locationTag(d: Delivery): Tag | null {
  const { geocodeStatus: status, approximate } = d.address;
  if (status === 'found' && !approximate) return null;
  if (status === 'not_found') return { text: 'Location not found', fg: c.danger, bg: c.dangerBg, icon: 'warning-outline' };
  return { text: approximate || status === 'approximate' ? 'Approximate location' : 'Location not verified', fg: c.warning, bg: c.warningBg, icon: 'warning-outline' };
}

/** A stop that is underway or done on an existing route: Delivered, Failed, or the stop's own status. */
function statusTag(d: Delivery): Tag {
  const text = STOP_STATUS[d.status]?.label || d.status;
  if (d.status === 'delivered') return { text, fg: c.success, bg: c.successBg, icon: 'checkmark' };
  if (d.status === 'failed') return { text, fg: c.danger, bg: c.dangerBg, icon: 'close' };
  return { text, fg: c.link, bg: c.linkBg, icon: 'time-outline' };
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'flex-start' },
  title: { color: c.text, fontSize: 26, fontWeight: '700', lineHeight: 30 },
  stats: { color: c.textSecondary, fontSize: 16, marginTop: 6 },
  context: { color: c.placeholder, fontSize: 13, marginTop: 2 },
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 28, paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: c.border },
  hint: { color: c.textSecondary, fontSize: 15 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 20, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: c.border },
  action: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  nameInput: { borderWidth: 1, borderColor: c.border, borderRadius: lr.field, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: c.text, marginBottom: 16 },
  optimise: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  link: { color: c.link, fontSize: 17, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 18 },
  divider: { borderTopWidth: 1, borderTopColor: c.border },
  badge: { width: 28, height: 28, borderRadius: 14, backgroundColor: c.soft, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  code: { color: c.text, fontSize: 18, fontWeight: '700' },
  address: { color: c.textSecondary, fontSize: 16, lineHeight: 21, marginTop: 4 },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, marginTop: 10 },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 24, paddingTop: 12, paddingBottom: 14, backgroundColor: c.background, borderTopWidth: 1, borderTopColor: c.border },
  backdrop: { flex: 1, backgroundColor: 'rgba(24,24,27,0.5)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 24, paddingTop: 10, paddingBottom: 32 },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: c.track, marginBottom: 20 },
  sheetTitle: { color: c.text, fontSize: 22, fontWeight: '700' },
  sheetSub: { color: c.textSecondary, fontSize: 15, marginTop: 6, marginBottom: 16 },
  type: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, marginBottom: 10, borderRadius: lr.field, borderWidth: 1, borderColor: c.border },
  typeOn: { borderColor: c.link, backgroundColor: c.linkBg },
});
