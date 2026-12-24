import { useCallback, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { AppTextInput } from '../components/AppTextInput';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { KeyboardAwareScrollView, useRevealOnFocus } from '../components/KeyboardAware';
import DatePicker from '../components/DatePicker';
import { Screen } from '../components/Kit';
import { LightButton, LightError } from '../components/LightKit';
import { ApiRequestError, errorText, get } from '../lib/api';
import { dayKey, dayLabel, defaultRouteName, fromDayKey, todayKey } from '../lib/format';
import { rememberRouteName } from '../lib/routeNames';
import { createStops, fetchCurrentRoute, type NewStop } from '../lib/v2api';
import type { Route } from '../lib/types';
import { useFocusEffect } from '../lib/useFocusEffect';
import { light as c, lightRadius as lr } from '../lib/theme';
import { useNav } from '../lib/nav';

const ROUTE_NAME_SUGGESTIONS = ['Morning run', 'Afternoon run', 'Evening run', 'Express run', 'City centre', 'Return trip'];

// Step 1 of Add route: pick the route's day (today, tomorrow or any later date) and name it. `initialDate` comes from
// Home when the rider adds a route for the day they are looking at. A day can have several routes: a new route never
// replaces another one.
export default function NewRoute({ initialDate }: { initialDate?: string }) {
  const { navigate, goBack } = useNav();
  const [name, setName] = useState('');
  const [date, setDate] = useState(() => (initialDate && initialDate > todayKey() ? initialDate : todayKey()));
  const [calendar, setCalendar] = useState(false);
  const [active, setActive] = useState<Route | null>(null);
  const [error, setError] = useState('');
  const [picker, setPicker] = useState(false);
  const [past, setPast] = useState<Route[] | null>(null);
  const [loadingPast, setLoadingPast] = useState(false);
  const [copyFrom, setCopyFrom] = useState<Route | null>(null);
  const [copying, setCopying] = useState(false);

  // Only one route can be underway; another route for today can be planned once it is finished.
  useFocusEffect(useCallback(() => {
    fetchCurrentRoute(todayKey())
      .then((route) => setActive(route?.status === 'active' ? route : null))
      .catch((err) => setError(err instanceof ApiRequestError ? err.message : 'Could not check your current route'));
  }, []));

  const today = dayKey(0);
  const tomorrow = dayKey(1);
  const picked = date !== today && date !== tomorrow;

  const fallback = defaultRouteName(date);
  const openPicker = () => {
    setPicker(true);
    if (past) return;
    setLoadingPast(true);
    get<Route[]>('/routes')
      .then((res) => setPast(res.data.filter((r) => r.stops.length > 0).slice(0, 8)))
      .catch((err) => { setPicker(false); setError(err instanceof ApiRequestError ? err.message : 'Could not load your past routes'); })
      .finally(() => setLoadingPast(false));
  };

  // Copies the addresses (not the parcel IDs) of a past route onto the chosen day as new stops.
  const copyStops = async (route: Route) => {
    const items: NewStop[] = [];
    for (const { delivery: d } of route.stops) {
      const raw = (d.address.normalized || d.address.raw || '').trim();
      if (raw.length < 5) continue;
      const located = d.address.geocodeStatus === 'found' && !d.address.approximate && d.address.latitude != null && d.address.longitude != null;
      items.push({
        address: { raw: d.address.raw || raw, ...(d.address.normalized ? { normalized: d.address.normalized } : {}) },
        serviceDate: date,
        ...(located ? { location: { latitude: d.address.latitude as number, longitude: d.address.longitude as number } } : {}),
        ...(d.customer.name || d.customer.phone ? { customer: { name: d.customer.name || undefined, phone: d.customer.phone || undefined } } : {}),
        ...(d.note ? { note: d.note } : {}),
      });
      if (items.length >= 300) break;
    }
    if (!items.length) return false;
    await createStops(items);
    return true;
  };

  const next = async () => {
    if (copying) return;
    setError('');
    const routeName = name.trim() || fallback;
    if (copyFrom) {
      setCopying(true);
      try {
        if (!(await copyStops(copyFrom))) { setError('That route has no addresses to copy.'); setCopying(false); return; }
      } catch (err) { setError(errorText(err, 'Could not copy the stops. Please try again.')); setCopying(false); return; }
      setCopying(false);
    }
    void rememberRouteName(date, routeName);
    navigate('AddStops', { name: routeName, date });
  };

  return (
    <Screen style={{ backgroundColor: c.background }}>
      <StatusBar style={c.statusBar} />
      <KeyboardAwareScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 24, paddingBottom: 120 }} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" onPress={goBack} hitSlop={12} accessibilityLabel="Back" style={{ alignSelf: 'flex-start' }}>
          <Ionicons name="arrow-back" size={26} color={c.text} />
        </Pressable>
        <Text style={s.title}>New route</Text>
        <Text style={s.subtitle}>Pick the day and give it a name. Planning tomorrow&apos;s route tonight saves time in the morning.</Text>
        <LightError text={error} />

        <Text style={s.label}>DAY</Text>
        <View style={s.tiles}>
          <DayTile top="Today" day={today} on={date === today} onPress={() => { setDate(today); setCalendar(false); }} />
          <DayTile top="Tomorrow" day={tomorrow} on={date === tomorrow} onPress={() => { setDate(tomorrow); setCalendar(false); }} />
          {picked ? (
            <DayTile top="Picked" day={date} on onPress={() => setCalendar((v) => !v)} />
          ) : (
            <Pressable accessibilityRole="button" onPress={() => setCalendar((v) => !v)} style={({ pressed }) => [s.tile, calendar && s.tileOpen, pressed && { opacity: 0.85 }]} accessibilityLabel="Pick a date">
              <Text style={s.tileTop}>Pick</Text>
              <Ionicons name="calendar-outline" size={28} color={c.text} style={{ marginTop: 6 }} />
            </Pressable>
          )}
        </View>
        {calendar ? <DatePicker light value={date} onChange={(key) => { setDate(key); setCalendar(false); }} /> : null}
        <Text style={s.chosen}>{fromDayKey(date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</Text>

        {active && date === todayKey() ? (
          <View style={s.notice}>
            <MaterialCommunityIcons name="progress-clock" size={20} color={c.warning} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.text, fontWeight: '600', fontSize: 15 }}>{active.name || 'A route'} is still underway</Text>
              <Text style={{ color: c.textSecondary, fontSize: 14, marginTop: 2, lineHeight: 20 }}>You can add stops now and plan them once it is finished, or pick Tomorrow.</Text>
            </View>
          </View>
        ) : null}

        <Text style={[s.label, { marginTop: 28 }]}>ROUTE NAME</Text>
        <NameField value={name} onChangeText={setName} placeholder={fallback} onSubmit={next} />
        <Text style={s.hint}>Optional. Tap a suggestion or type your own.</Text>
        <View style={s.chips}>
          {ROUTE_NAME_SUGGESTIONS.map((suggestion) => (
            <Pressable key={suggestion} accessibilityRole="button" accessibilityLabel={`Use the name ${suggestion}`} accessibilityState={{ selected: name === suggestion }}
              onPress={() => setName(suggestion)} style={({ pressed }) => [s.chip, name === suggestion && s.chipOn, pressed && { opacity: 0.85 }]}>
              <Text style={[s.chipText, name === suggestion && { color: c.onInk }]}>{suggestion}</Text>
            </Pressable>
          ))}
        </View>

        <Pressable accessibilityRole="button" accessibilityLabel="Copy stops from a previous route" onPress={copyFrom ? () => setCopyFrom(null) : openPicker}
          style={({ pressed }) => [s.row, { marginTop: 24 }, pressed && { opacity: 0.85 }]}>
          <MaterialCommunityIcons name="content-copy" size={22} color={c.text} />
          <Text style={s.rowText}>{copyFrom ? `Copying ${copyFrom.stops.length} stops from ${copyFrom.name || dayLabel(copyFrom.serviceDate)}` : 'Copy stops from a previous route'}</Text>
          <Ionicons name={copyFrom ? 'close-circle' : 'chevron-forward'} size={20} color={c.placeholder} />
        </Pressable>
      </KeyboardAwareScrollView>

      <View style={s.footer}>
        <LightButton title="Continue to stops" icon={<Ionicons name="arrow-forward" size={22} color={c.onInk} />} onPress={next} loading={copying} style={{ flexDirection: 'row-reverse' }} />
      </View>

      <Modal visible={picker} transparent animationType="slide" onRequestClose={() => setPicker(false)}>
        <Pressable style={s.backdrop} onPress={() => setPicker(false)} accessibilityLabel="Close" />
        <View style={s.sheet}>
          <View style={s.grabber} />
          <Text style={s.sheetTitle}>Copy stops from</Text>
          <Text style={s.sheetSub}>Addresses are copied as new stops on the day you picked. Parcel IDs are not.</Text>
          {loadingPast ? <ActivityIndicator color={c.text} style={{ marginVertical: 24 }} /> : null}
          {!loadingPast && past && !past.length ? <Text style={s.sheetSub}>You have no finished routes with stops yet.</Text> : null}
          {(past ?? []).map((r) => (
            <Pressable key={r.id} accessibilityRole="button" onPress={() => { setCopyFrom(r); setPicker(false); }} style={({ pressed }) => [s.pastRow, pressed && { opacity: 0.85 }]}>
              <View style={{ flex: 1 }}>
                <Text style={s.rowText} numberOfLines={1}>{r.name || dayLabel(r.serviceDate)}</Text>
                <Text style={{ color: c.textSecondary, fontSize: 14, marginTop: 2 }}>{dayLabel(r.serviceDate)} · {r.stops.length} stops</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={c.placeholder} />
            </Pressable>
          ))}
        </View>
      </Modal>
    </Screen>
  );
}

function DayTile({ top, day, on, onPress }: { top: string; day: string; on: boolean; onPress: () => void }) {
  const d = fromDayKey(day);
  const fg = on ? c.onInk : c.text;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.tile, on && s.tileOn, pressed && { opacity: 0.85 }]} accessibilityRole="button" accessibilityState={{ selected: on }}>
      <Text style={[s.tileTop, { color: fg }]}>{top}</Text>
      <Text style={[s.tileDay, { color: fg }]}>{d.getDate()}</Text>
      <Text style={[s.tileWeek, { color: on ? c.onInk : c.textSecondary }]}>{d.toLocaleDateString(undefined, { weekday: 'short' })}</Text>
    </Pressable>
  );
}

function NameField({ value, onChangeText, placeholder, onSubmit }: { value: string; onChangeText: (v: string) => void; placeholder: string; onSubmit: () => void }) {
  const reveal = useRevealOnFocus();
  return (
    <View style={s.field}>
      <Ionicons name="flag-outline" size={22} color={c.textSecondary} />
      <AppTextInput value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={c.placeholder} style={s.input}
        maxLength={80} returnKeyType="next" onSubmitEditing={onSubmit} onFocus={reveal} />
    </View>
  );
}

const s = StyleSheet.create({
  title: { color: c.text, fontSize: 30, fontWeight: '800', letterSpacing: -0.5, marginTop: 28 },
  subtitle: { color: c.textSecondary, fontSize: 16, lineHeight: 23, marginTop: 10, marginBottom: 24 },
  label: { color: c.textSecondary, fontSize: 13, fontWeight: '600', letterSpacing: 1.2, marginBottom: 12 },
  tiles: { flexDirection: 'row', gap: 12 },
  tile: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 84, borderRadius: 18, backgroundColor: c.soft, paddingVertical: 10 },
  tileOn: { backgroundColor: c.ink },
  tileOpen: { backgroundColor: c.track },
  tileTop: { color: c.text, fontSize: 14, fontWeight: '500' },
  tileDay: { fontSize: 24, fontWeight: '800', marginTop: 2 },
  tileWeek: { fontSize: 13, marginTop: 2 },
  chosen: { color: c.textSecondary, fontSize: 15, marginTop: 14 },
  notice: { flexDirection: 'row', gap: 10, padding: 14, borderRadius: lr.field, backgroundColor: c.warningBg, marginTop: 16 },
  field: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 16, borderRadius: lr.field, backgroundColor: c.soft },
  input: { flex: 1, color: c.text, fontSize: 17, paddingVertical: 12 },
  hint: { color: c.textSecondary, fontSize: 14, marginTop: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  chip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, backgroundColor: c.soft },
  chipOn: { backgroundColor: c.ink },
  chipText: { color: c.text, fontSize: 14, fontWeight: '500' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10 },
  rowText: { flex: 1, color: c.text, fontSize: 17 },
  link: { color: c.link, fontSize: 17, fontWeight: '500' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: c.background, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 24, paddingBottom: 32, paddingTop: 10 },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: c.border, marginBottom: 16 },
  sheetTitle: { color: c.text, fontSize: 20, fontWeight: '800' },
  sheetSub: { color: c.textSecondary, fontSize: 14, lineHeight: 20, marginTop: 6, marginBottom: 8 },
  pastRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderTopWidth: 1, borderTopColor: c.border },
  divider: { height: 1, backgroundColor: c.border, marginVertical: 10 },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 24, paddingTop: 12, paddingBottom: 14, backgroundColor: c.background, borderTopWidth: 1, borderTopColor: c.border },
});
