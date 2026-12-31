import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import AreaMap from '../components/AreaMap';
import { Screen } from '../components/Kit';
import { LightButton, LightError } from '../components/LightKit';
import { ApiRequestError, post } from '../lib/api';
import type { Point } from '../lib/areas';
import { getRouteOrigin } from '../lib/location';
import { useNav } from '../lib/nav';
import { usePrefs } from '../lib/prefs';
import { reloadRoutes } from '../lib/queries';
import { stopId } from '../lib/routeStops';
import { light as c } from '../lib/theme';
import type { Route } from '../lib/types';
import { useFocusEffect } from '../lib/useFocusEffect';
import { fetchRoute } from '../lib/v2api';

const MAX_AREAS = 10;

/** The rider circles areas on the map; the open stops are then ordered area 1 first, then 2, 3… */
export default function AreaPicker({ routeId }: { routeId: string }) {
  const { goBack } = useNav();
  const { stopIds } = usePrefs();
  const [route, setRoute] = useState<Route | null>(null);
  const [areas, setAreas] = useState<Point[][]>([]);
  const [drawing, setDrawing] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useFocusEffect(useCallback(() => {
    fetchRoute(routeId)
      .then((r) => { setRoute(r); setError(''); })
      .catch((err) => setError(err instanceof ApiRequestError ? err.message : 'Could not load this route'));
  }, [routeId]));

  const stops = useMemo(() => (route?.stops ?? []).flatMap((stop) => {
    const { latitude, longitude } = stop.delivery.address;
    const open = stop.delivery.status === 'pending' || stop.delivery.status === 'in_progress';
    return open && latitude != null && longitude != null ? [{ id: stop.delivery.id, label: stopId(stop, stopIds, route!.stops), latitude, longitude }] : [];
  }), [route, stopIds]);

  const apply = async () => {
    if (!route) return;
    setBusy(true);
    setError('');
    try {
      const origin = route.status === 'planned' ? route.origin : await getRouteOrigin();
      await post(`/routes/${routeId}/optimize-areas`, { areas, ...(origin ? { origin } : {}) });
      reloadRoutes();
      goBack();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not order the stops. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen style={{ backgroundColor: c.background }}>
      <StatusBar style={c.statusBar} />
      <View style={s.head}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={goBack} hitSlop={12}><Ionicons name="arrow-back" size={26} color={c.text} /></Pressable>
        <View style={{ flex: 1, marginLeft: 16 }}>
          <Text style={s.title}>Choose areas</Text>
          <Text style={s.sub}>{drawing ? 'Circle the area to do first, then the next.' : 'Move the map, then tap Draw.'}</Text>
        </View>
      </View>
      {route ? <AreaMap stops={stops} areas={areas} drawing={drawing && areas.length < MAX_AREAS} onArea={(area) => setAreas((list) => [...list, area])} />
        : <View style={{ flex: 1, justifyContent: 'center' }}>{error ? null : <ActivityIndicator color={c.ink} />}</View>}
      <View style={s.footer}>
        <LightError text={error} />
        <View style={{ flexDirection: 'row', gap: 10, marginBottom: 10 }}>
          <LightButton title={drawing ? 'Move map' : 'Draw'} variant="outline" onPress={() => setDrawing(!drawing)} style={{ flex: 1 }} />
          <LightButton title="Remove last" variant="outline" onPress={() => setAreas((list) => list.slice(0, -1))} disabled={!areas.length || busy} style={{ flex: 1 }} />
        </View>
        <LightButton title={areas.length ? `Optimise ${areas.length} area${areas.length === 1 ? '' : 's'}` : 'Draw an area first'} onPress={() => void apply()} loading={busy} disabled={!areas.length} />
      </View>
    </Screen>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 14 },
  title: { color: c.text, fontSize: 22, fontWeight: '800' },
  sub: { color: c.textSecondary, fontSize: 14, marginTop: 2 },
  footer: { paddingHorizontal: 20, paddingVertical: 12, backgroundColor: c.background },
});
