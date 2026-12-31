import { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import GoogleRouteMap, { type MapStop } from './GoogleRouteMap';
import { useNav } from '../lib/nav';
import { usePrefs } from '../lib/prefs';
import { stopId } from '../lib/routeStops';
import { light as c } from '../lib/theme';
import type { Route } from '../lib/types';

/** Home's map (like Spoke): the current route's stops, with round buttons for the menu, drawing areas and the route. */
export default function HomeMap({ route, center }: { route: Route | null; center: { latitude: number; longitude: number } | null }) {
  const { navigate, switchTab } = useNav();
  const { stopIds } = usePrefs();
  const stops = useMemo<MapStop[]>(() => (route?.stops ?? []).flatMap((stop) => {
    const { latitude, longitude } = stop.delivery.address;
    if (latitude == null || longitude == null) return [];
    const status = stop.delivery.status;
    const kind: MapStop['kind'] = status === 'delivered' ? 'done' : status === 'failed' ? 'failed' : 'upcoming';
    return [{ id: stop.delivery.id, latitude, longitude, label: stopId(stop, stopIds, route!.stops), title: stop.delivery.address.raw, kind }];
  }), [route, stopIds]);
  const open = route && route.status !== 'completed' ? route : null;

  return (
    <View>
      {/* A new map per route, so it opens framed on that route. */}
      <GoogleRouteMap key={route?.id ?? 'none'} light stops={stops} maxStops={25} position={null} path={[]} order={[]} initialCenter={center} style={{ height: 300 }} />
      <View style={s.buttons}>
        <Round icon="menu" label="Account and settings" onPress={() => switchTab('account')} />
        {open ? <Round icon="pencil" label="Choose areas on the map" onPress={() => navigate('AreaPicker', { routeId: open.id })} /> : null}
        {route ? <Round icon="map-outline" label="Open the route" onPress={() => navigate('RouteMapScreen', { routeId: route.id })} /> : null}
      </View>
    </View>
  );
}

function Round({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={6} style={({ pressed }) => [s.round, pressed && { opacity: 0.8 }]}>
      <Ionicons name={icon} size={22} color={c.text} />
    </Pressable>
  );
}

const s = StyleSheet.create({
  buttons: { position: 'absolute', left: 16, top: 16, gap: 10 },
  round: { width: 44, height: 44, borderRadius: 22, backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 4 },
});
