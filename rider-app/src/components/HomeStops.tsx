import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppTextInput } from './AppTextInput';
import { useNav } from '../lib/nav';
import { usePrefs } from '../lib/prefs';
import { stopCardText, timeOnly } from '../lib/format';
import { stopId } from '../lib/routeStops';
import { light as c, lightRadius as lr } from '../lib/theme';
import type { Route } from '../lib/types';

// Home draws the first rows only; the route's own screen has them all.
const SHOWN = 30;

/** The current route's stops under Home's map, searchable by ID or address. */
export default function HomeStops({ route }: { route: Route }) {
  const { navigate } = useNav();
  const { stopIds } = usePrefs();
  const [query, setQuery] = useState('');
  const wanted = query.trim().toLowerCase();
  const rows = route.stops
    .map((stop) => ({ stop, id: stopId(stop, stopIds, route.stops), ...stopCardText(stop.delivery) }))
    .filter((row) => !wanted || `${row.id} ${row.title} ${row.address}`.toLowerCase().includes(wanted));

  return (
    <View style={{ marginTop: 28 }}>
      <Text style={s.heading}>{route.stops.length} stop{route.stops.length === 1 ? '' : 's'} · {route.name || 'Route'}</Text>
      <AppTextInput value={query} onChangeText={setQuery} placeholder="Search stops" placeholderTextColor={c.placeholder} style={s.search} />
      {rows.slice(0, SHOWN).map(({ stop, id, title, address }, i) => {
        const d = stop.delivery;
        const at = d.deliveredAt ?? d.failedAt;
        return (
          <Pressable accessibilityRole="button" key={d.id} onPress={() => navigate('DeliveryDetail', { id: d.id })} style={({ pressed }) => [s.row, i > 0 && s.divider, pressed && { opacity: 0.7 }]}>
            <Text style={s.id}>{id}</Text>
            <View style={{ flex: 1 }}>
              <Text style={s.title} numberOfLines={1}>{title}</Text>
              {address ? <Text style={s.address} numberOfLines={1}>{address}</Text> : null}
            </View>
            {d.status === 'delivered' || d.status === 'failed' ? (
              <View style={{ alignItems: 'flex-end' }}>
                <Ionicons name={d.status === 'delivered' ? 'checkmark-circle' : 'close-circle'} size={20} color={d.status === 'delivered' ? c.success : c.danger} />
                {at ? <Text style={s.address}>{timeOnly(at)}</Text> : null}
              </View>
            ) : <Ionicons name="chevron-forward" size={20} color={c.placeholder} />}
          </Pressable>
        );
      })}
      {rows.length > SHOWN || !rows.length ? (
        <Pressable accessibilityRole="button" onPress={() => navigate('RouteMapScreen', { routeId: route.id })} hitSlop={8} style={{ alignSelf: 'center', paddingVertical: 14 }}>
          <Text style={{ color: c.link, fontSize: 15, fontWeight: '600' }}>{rows.length ? `See all ${rows.length} stops` : 'No stop matches. Open the route'}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  heading: { color: c.text, fontSize: 18, fontWeight: '700', marginBottom: 10 },
  search: { minHeight: 46, borderRadius: lr.field, borderWidth: 1, borderColor: c.border, paddingHorizontal: 14, color: c.text, fontSize: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14 },
  divider: { borderTopWidth: 1, borderTopColor: c.border },
  id: { minWidth: 36, color: c.text, fontSize: 16, fontWeight: '800' },
  title: { color: c.text, fontSize: 16, fontWeight: '600' },
  address: { color: c.textSecondary, fontSize: 13, marginTop: 2 },
});
