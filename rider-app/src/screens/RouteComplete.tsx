import { kmParts, usePrefs } from '../lib/prefs';
import { memo, useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { Screen } from '../components/Kit';
import { LightButton, LightError } from '../components/LightKit';
import { ApiRequestError, post } from '../lib/api';
import { reloadRoutes } from '../lib/queries';
import { getRouteOrigin } from '../lib/location';
import { fetchRoute } from '../lib/v2api';
import { useAuth } from '../lib/auth';
import { FAILURE_LABELS, stopCardText, todayKey } from '../lib/format';
import type { Delivery, Route, RouteStop } from '../lib/types';
import { useFocusEffect } from '../lib/useFocusEffect';
import { useNav } from '../lib/nav';
import { submitStopEvent } from '../lib/outbox';
import { lastFinished } from '../lib/routeStops';
import { light as c } from '../lib/theme';

/**
 * Shown once the last stop of a route is delivered or failed (design_pref "Route complete"), or the rider completed it
 * with stops still open. Those are the missed stops: they can be moved to a new route, or the completion undone.
 */
export default function RouteComplete({ routeId }: { routeId: string }) {
  const { units } = usePrefs();
  const { navigate, resetTab, resetTo, switchTab } = useNav();
  const [busy, setBusy] = useState<'move' | 'undo' | 'last' | null>(null);
  const { user } = useAuth();
  const [route, setRoute] = useState<Route | null>(null);
  const [error, setError] = useState('');

  useFocusEffect(useCallback(() => {
    fetchRoute(routeId)
      .then((r) => { setRoute(r); setError(''); })
      .catch((err) => setError(err instanceof ApiRequestError ? err.message : 'Could not load this route'));
  }, [routeId]));

  const home = () => { resetTab('home'); switchTab('home'); };
  const firstName = user?.fullName.split(' ')[0] || '';
  const failed = route ? route.stops.filter((stop) => stop.delivery.status === 'failed') : [];
  const missed = route ? route.stops.filter((stop) => stop.delivery.status === 'pending' || stop.delivery.status === 'in_progress') : [];
  const minutes = route?.summary.routeMinutes ?? null;
  const openStop = useCallback((d: Delivery) => navigate('DeliveryDetail', { id: d.id }), [navigate]);

  const undo = async () => {
    setBusy('undo');
    try {
      await post(`/routes/${routeId}/reopen`);
      reloadRoutes();
      resetTo('RouteMapScreen', { routeId });
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not undo. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  };
  // The last tap finished the route by itself: taking it back puts the route underway again.
  const last = route && !missed.length ? lastFinished(route) : null;
  const undoLast = async () => {
    if (!last) return;
    setBusy('last');
    try {
      await submitStopEvent(last.delivery.id, { type: 'undo' }, `Undo · ${stopCardText(last.delivery).title}`);
      reloadRoutes();
      resetTo('RouteMapScreen', { routeId });
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not undo. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  };
  const move = async () => {
    setBusy('move');
    try {
      const origin = await getRouteOrigin();
      const res = await post<{ moved: number; route: Route | null }>(`/routes/${routeId}/carry-missed`, { date: todayKey(), ...(origin ? { origin } : {}) });
      reloadRoutes();
      if (res.data.route) { resetTo('RoutePreview', { routeId: res.data.route.id }); return; }
      // Moved, but the new route could not be planned: they wait on Home to be planned.
      Alert.alert('Stops moved', 'The missed stops are saved for today. Plan them from Home.');
      home();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not move the stops. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen style={{ backgroundColor: c.background }}>
      <StatusBar style={c.statusBar} />
      <FlashList
        data={[...missed, ...failed]}
        keyExtractor={(stop) => stop.delivery.id}
        contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 56, paddingBottom: missed.length || last ? 210 : 120 }}
        renderItem={({ item, index }) => (
          <>
            {index === 0 && missed.length ? <Text style={[s.sectionTitle, s.section]}>{missed.length === 1 ? 'Missed stop' : 'Missed stops'}</Text> : null}
            {index === missed.length ? <Text style={[s.sectionTitle, s.section]}>{failed.length === 1 ? 'Failed stop' : 'Failed stops'}</Text> : null}
            <ResultRow stop={item} onOpen={openStop} />
          </>
        )}
        ListHeaderComponent={<>
        <View style={s.badge}><Ionicons name="checkmark" size={56} color={c.success} /></View>
        <Text style={s.title}>Route complete!</Text>
        <Text style={s.sub}>Great work today{firstName ? `, ${firstName}` : ''}</Text>
        <LightError text={error} />

        {route ? (
          <>
            <View style={s.stats}>
              <Stat value={String(route.summary.delivered)} label="Delivered" color={c.success} />
              <Stat value={String(route.summary.failed)} label="Failed" color={route.summary.failed ? c.danger : c.text} />
              {missed.length ? <Stat value={String(missed.length)} label="Missed" color={c.warning} /> : null}
              <Stat value={route.distanceKm > 0 ? kmParts(route.distanceKm, units)[0] : '—'} unit={route.distanceKm > 0 ? kmParts(route.distanceKm, units)[1] : undefined} label="Distance" />
              {minutes != null ? (
                <View style={{ flex: 1, alignItems: 'center' }}>
                  <Text style={s.statValue} numberOfLines={1} adjustsFontSizeToFit>
                    {minutes >= 60 ? <>{Math.floor(minutes / 60)}<Text style={s.unit}>h </Text></> : null}{minutes % 60}<Text style={s.unit}>m</Text>
                  </Text>
                  <Text style={s.statLabel}>Time</Text>
                </View>
              ) : <Stat value="—" label="Time" />}
            </View>
          </>
        ) : !error ? <ActivityIndicator color={c.ink} style={{ marginTop: 32 }} /> : null}
        </>}
      />

      <View style={s.footer}>
        {missed.length ? (
          <>
            <LightButton title="Move missed stops to a new route" onPress={() => void move()} loading={busy === 'move'} disabled={!!busy} />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
              <LightButton title="Undo complete" variant="outline" onPress={() => void undo()} loading={busy === 'undo'} disabled={!!busy} style={{ flex: 1 }} />
              <LightButton title="Home" variant="outline" onPress={home} disabled={!!busy} style={{ flex: 1 }} />
            </View>
          </>
        ) : (
          <>
            <LightButton title="Back to home" onPress={home} disabled={!!busy} />
            {last ? <LightButton title={`Undo last ${last.delivery.status} stop`} variant="outline" onPress={() => void undoLast()} loading={busy === 'last'} disabled={!!busy} style={{ marginTop: 10 }} /> : null}
          </>
        )}
      </View>
    </Screen>
  );
}

/** A missed or failed stop: tap to open it. Memoised so long routes scroll smoothly. */
const ResultRow = memo(function ResultRow({ stop, onOpen }: { stop: RouteStop; onOpen: (d: Delivery) => void }) {
  const d = stop.delivery;
  const { title, address } = stopCardText(d);
  const isFailed = d.status === 'failed';
  return (
    <Pressable accessibilityRole="button" onPress={() => onOpen(d)} style={({ pressed }) => [s.row, pressed && { opacity: 0.7 }]}>
      <View style={[s.num, !isFailed && { backgroundColor: c.warningBg }]}><Text style={{ color: isFailed ? c.danger : c.warning, fontSize: 16, fontWeight: '700' }}>{stop.order}</Text></View>
      <View style={{ flex: 1, marginLeft: 14, marginRight: 8 }}>
        <Text style={s.code} numberOfLines={1}>{title}</Text>
        {address ? <Text style={s.address} numberOfLines={2}>{address}</Text> : null}
        {d.failure ? (
          <View style={s.reason}><Text style={{ color: c.danger, fontSize: 14, fontWeight: '500' }}>{FAILURE_LABELS[d.failure.reason] ?? d.failure.reason}</Text></View>
        ) : null}
      </View>
      <Ionicons name="chevron-forward" size={20} color={c.placeholder} />
    </Pressable>
  );
});

function Stat({ value, unit, label, color = c.text }: { value: string; unit?: string; label: string; color?: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <Text style={[s.statValue, { color }]} numberOfLines={1} adjustsFontSizeToFit>{value}{unit ? <Text style={s.unit}> {unit}</Text> : null}</Text>
      <Text style={s.statLabel}>{label}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  badge: { alignSelf: 'center', width: 96, height: 96, borderRadius: 48, backgroundColor: c.successBg, alignItems: 'center', justifyContent: 'center' },
  title: { color: c.text, fontSize: 30, fontWeight: '800', letterSpacing: -0.5, textAlign: 'center', marginTop: 28 },
  sub: { color: c.textSecondary, fontSize: 17, textAlign: 'center', marginTop: 8, marginBottom: 12 },
  stats: { flexDirection: 'row', gap: 6, marginTop: 28, paddingBottom: 28, borderBottomWidth: 1, borderBottomColor: c.border },
  statValue: { color: c.text, fontSize: 30, fontWeight: '800', letterSpacing: -0.5 },
  unit: { fontSize: 15, fontWeight: '600', color: c.textSecondary },
  statLabel: { color: c.textSecondary, fontSize: 15, marginTop: 4 },
  section: { marginTop: 24 },
  sectionTitle: { color: c.text, fontSize: 18, fontWeight: '600', marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 14 },
  num: { width: 30, height: 30, borderRadius: 15, backgroundColor: c.dangerBg, alignItems: 'center', justifyContent: 'center' },
  code: { color: c.text, fontSize: 17, fontWeight: '700' },
  address: { color: c.textSecondary, fontSize: 15, lineHeight: 21, marginTop: 4 },
  reason: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: c.dangerBg, marginTop: 8 },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 24, paddingTop: 12, paddingBottom: 14, backgroundColor: c.background },
});
