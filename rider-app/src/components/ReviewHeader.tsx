import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { light as c, lightRadius as lr } from '../lib/theme';

type Props = {
  /** "Friday run · Today · Planned" */
  context: string;
  stops: number;
  distance: string;
  time: string;
  /** Under the time: "Driving" while the route is open, "Total time" when it is done. */
  timeLabel: string;
  /** The order is being worked out: the buttons wait. */
  busy: boolean;
  onBack: () => void;
  /** Each of these is left out when the rider cannot do it now (e.g. on a finished route). */
  onMore?: () => void;
  onOptimise?: () => void;
  onMyLocation?: () => void;
  onStartLocation?: () => void;
  onAddStops?: () => void;
};

/** The top of Review stops: the route at a glance, how to order it, and the title of the list below. */
export default function ReviewHeader({ context, stops, distance, time, timeLabel, busy, onBack, onMore, onOptimise, onMyLocation, onStartLocation, onAddStops }: Props) {
  return (
    <>
      <View style={s.header}>
        <Pressable accessibilityRole="button" onPress={onBack} hitSlop={12} accessibilityLabel="Back"><Ionicons name="arrow-back" size={26} color={c.text} /></Pressable>
        <View style={{ flex: 1, marginHorizontal: 16 }}>
          <Text style={s.title}>Review stops</Text>
          <Text style={s.context} numberOfLines={1}>{context}</Text>
        </View>
        {onMore ? <Pressable accessibilityRole="button" onPress={onMore} hitSlop={12} accessibilityLabel="Route options" style={s.more}><Ionicons name="ellipsis-horizontal" size={20} color={c.text} /></Pressable> : null}
      </View>

      <View style={s.summary}>
        <Figure value={String(stops)} label={stops === 1 ? 'Stop' : 'Stops'} />
        <View style={s.line} />
        <Figure value={distance} label="Distance" />
        <View style={s.line} />
        <Figure value={time} label={timeLabel} />
      </View>

      {onOptimise ? (
        <View style={s.buttons}>
          <Action title="Optimise" label="Optimise route" disabled={busy} onPress={onOptimise}
            icon={busy ? <ActivityIndicator size="small" color={c.text} /> : <Ionicons name="sparkles-outline" size={18} color={c.text} />} />
          {onMyLocation ? (
            <Action title="From my location" label="Optimise from my location" disabled={busy} onPress={onMyLocation} icon={<Ionicons name="navigate-outline" size={18} color={c.text} />} />
          ) : null}
        </View>
      ) : null}

      {onStartLocation ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Change start location" disabled={busy} onPress={onStartLocation} style={({ pressed }) => [s.start, pressed && { opacity: 0.7 }]}>
          <Ionicons name="location-outline" size={20} color={c.textSecondary} />
          <Text style={s.startText}>Start location</Text>
          <Text style={s.link}>Change</Text>
        </Pressable>
      ) : null}

      <View style={s.list}>
        <View style={{ flex: 1 }}>
          <Text style={s.listTitle}>Stops</Text>
          {onOptimise && stops > 1 ? <Text style={s.hint}>Use the arrows to reorder</Text> : null}
        </View>
        {onAddStops ? (
          <Pressable accessibilityRole="button" onPress={onAddStops} hitSlop={10} style={s.add}>
            <Ionicons name="add" size={20} color={c.link} /><Text style={s.link}>Add stops</Text>
          </Pressable>
        ) : null}
      </View>
    </>
  );
}

function Figure({ value, label }: { value: string; label: string }) {
  return (
    <View style={s.figure}>
      <Text style={s.value} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      <Text style={s.figureLabel}>{label}</Text>
    </View>
  );
}

function Action({ title, label, icon, disabled, onPress }: { title: string; label: string; icon: ReactNode; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [s.button, disabled && { opacity: 0.5 }, pressed && { backgroundColor: c.soft }]}>
      {icon}
      <Text style={s.buttonText} numberOfLines={1} adjustsFontSizeToFit>{title}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center' },
  title: { color: c.text, fontSize: 24, fontWeight: '700', lineHeight: 30 },
  context: { color: c.textSecondary, fontSize: 14, marginTop: 2 },
  more: { width: 40, height: 40, borderRadius: 20, backgroundColor: c.soft, alignItems: 'center', justifyContent: 'center' },
  summary: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.soft, borderRadius: lr.field, paddingVertical: 16, marginTop: 22 },
  figure: { flex: 1, alignItems: 'center', paddingHorizontal: 6 },
  value: { color: c.text, fontSize: 19, fontWeight: '700' },
  figureLabel: { color: c.textSecondary, fontSize: 13, marginTop: 3 },
  line: { width: 1, height: 30, backgroundColor: c.border },
  buttons: { flexDirection: 'row', gap: 10, marginTop: 12 },
  button: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 48, paddingHorizontal: 10, borderRadius: lr.field, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface },
  buttonText: { color: c.text, fontSize: 15, fontWeight: '600', flexShrink: 1 },
  start: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, marginTop: 6 },
  startText: { flex: 1, color: c.text, fontSize: 15 },
  link: { color: c.link, fontSize: 15, fontWeight: '600' },
  list: { flexDirection: 'row', alignItems: 'center', marginTop: 14, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: c.border },
  listTitle: { color: c.text, fontSize: 18, fontWeight: '700' },
  hint: { color: c.textSecondary, fontSize: 13, marginTop: 2 },
  add: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
