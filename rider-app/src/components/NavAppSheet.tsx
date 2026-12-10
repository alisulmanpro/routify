import { useCallback, useState, type ReactNode } from 'react';
import { Alert, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { loadNavPreference, NAV_APP_LABEL, openDirectionsIn, saveNavPreference, type NavApp, type NavPreference } from '../lib/navApps';
import type { Delivery } from '../lib/types';
import { light as c } from '../lib/theme';

const APPS: { key: NavApp; icon: keyof typeof Ionicons.glyphMap; hint: string }[] = [
  { key: 'google', icon: 'navigate-outline', hint: 'Turn-by-turn directions' },
  { key: 'waze', icon: 'car-outline', hint: 'Live traffic and alerts' },
  { key: 'routify', icon: 'map-outline', hint: 'Stay in Routify: map and next stop' },
];

type Props = {
  visible: boolean;
  /** Choosing for one stop (shows "Always use this app") or changing the saved choice in Account (also offers "Ask every time"). */
  mode: 'stop' | 'setting';
  current?: NavPreference;
  onPick: (app: NavApp, remember: boolean) => void;
  onAsk?: () => void;
  onClose: () => void;
};

/** "Navigate with": Google Maps, Waze or Routify's own map. */
export function NavAppSheet({ visible, mode, current, onPick, onAsk, onClose }: Props) {
  const [remember, setRemember] = useState(false);
  const row = (key: NavApp, icon: keyof typeof Ionicons.glyphMap, hint: string) => (
    <Pressable key={key} accessibilityRole="button" accessibilityLabel={NAV_APP_LABEL[key]} accessibilityState={{ selected: current === key }}
      onPress={() => onPick(key, mode === 'setting' || remember)} style={({ pressed }) => [s.row, pressed && { opacity: 0.85 }]}>
      <View style={s.icon}><Ionicons name={icon} size={22} color={c.text} /></View>
      <View style={{ flex: 1 }}>
        <Text style={s.rowTitle}>{NAV_APP_LABEL[key]}</Text>
        <Text style={s.rowHint}>{hint}</Text>
      </View>
      {current === key ? <Ionicons name="checkmark" size={22} color={c.ink} /> : null}
    </Pressable>
  );
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={s.backdrop}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={s.sheet}>
          <View style={s.grabber} />
          <Text style={s.title}>{mode === 'stop' ? 'Navigate with' : 'Navigation app'}</Text>
          {APPS.map((a) => row(a.key, a.icon, a.hint))}
          {mode === 'stop' ? (
            <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: remember }} onPress={() => setRemember((v) => !v)} style={s.remember}>
              <Ionicons name={remember ? 'checkbox' : 'square-outline'} size={24} color={c.ink} />
              <Text style={s.rememberText}>Always use this app</Text>
            </Pressable>
          ) : (
            <Pressable accessibilityRole="button" accessibilityState={{ selected: current === 'ask' }} onPress={onAsk} style={({ pressed }) => [s.row, pressed && { opacity: 0.85 }]}>
              <View style={s.icon}><Ionicons name="help-outline" size={22} color={c.text} /></View>
              <View style={{ flex: 1 }}>
                <Text style={s.rowTitle}>{NAV_APP_LABEL.ask}</Text>
                <Text style={s.rowHint}>Choose each time you tap Navigate</Text>
              </View>
              {current === 'ask' ? <Ionicons name="checkmark" size={22} color={c.ink} /> : null}
            </Pressable>
          )}
        </View>
      </View>
    </Modal>
  );
}

/**
 * Directions to a stop in the rider's navigation app. With no saved choice the sheet asks first; "Always use this app"
 * saves it (Account > Navigation app changes it later). Render `sheet` once in the screen.
 */
export function useDirections(onRoutify?: () => void): { go: (delivery: Delivery) => Promise<void>; sheet: ReactNode } {
  const [pending, setPending] = useState<Delivery | null>(null);

  const launch = useCallback(async (app: NavApp, delivery: Delivery) => {
    if (app === 'routify') { onRoutify?.(); return; }
    if (!(await openDirectionsIn(app, delivery))) Alert.alert('Could not open directions', `Install ${NAV_APP_LABEL[app]} or pick another navigation app.`);
  }, [onRoutify]);

  const go = useCallback(async (delivery: Delivery) => {
    const pref = await loadNavPreference();
    if (pref === 'ask') setPending(delivery);
    else await launch(pref, delivery);
  }, [launch]);

  const sheet = (
    <NavAppSheet visible={!!pending} mode="stop" onClose={() => setPending(null)}
      onPick={(app, remember) => {
        const delivery = pending;
        setPending(null);
        if (remember) void saveNavPreference(app);
        if (delivery) void launch(app, delivery);
      }} />
  );
  return { go, sheet };
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(24,24,27,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 24, paddingTop: 10, paddingBottom: 28 },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: c.track, marginBottom: 20 },
  title: { color: c.text, fontSize: 24, fontWeight: '800', letterSpacing: -0.3, marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12 },
  icon: { width: 44, height: 44, borderRadius: 22, backgroundColor: c.soft, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { color: c.text, fontSize: 17, fontWeight: '600' },
  rowHint: { color: c.textSecondary, fontSize: 14, marginTop: 2 },
  remember: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, marginTop: 6, borderTopWidth: 1, borderTopColor: c.border },
  rememberText: { color: c.text, fontSize: 16 },
});
