import { useEffect, useState, type ReactNode } from 'react';
import { Keyboard, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { light as c } from '../lib/theme';

// A Modal sits outside the screen's keyboard handling, so the sheet lifts itself above the keyboard.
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

/** A bottom sheet like the "Navigation app" one: a title, then options (SheetOption) or any content. */
export function OptionSheet({ visible, title, subtitle, onClose, children }: { visible: boolean; title: string; subtitle?: string; onClose: () => void; children: ReactNode }) {
  const keyboard = useKeyboardHeight(visible);
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[s.backdrop, { paddingBottom: keyboard }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={s.sheet}>
          <View style={s.grabber} />
          <Text style={s.title}>{title}</Text>
          {subtitle ? <Text style={s.subtitle}>{subtitle}</Text> : null}
          <ScrollView bounces={false} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={{ marginTop: 6 }}>{children}</ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export function SheetOption({ icon, title, hint, selected, danger, onPress }: { icon: keyof typeof Ionicons.glyphMap; title: string; hint?: string; selected?: boolean; danger?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ selected: !!selected }} onPress={onPress} style={({ pressed }) => [s.row, pressed && { opacity: 0.85 }]}>
      <View style={s.icon}><Ionicons name={icon} size={22} color={danger ? c.danger : c.text} /></View>
      <View style={{ flex: 1 }}>
        <Text style={[s.rowTitle, danger && { color: c.danger }]}>{title}</Text>
        {hint ? <Text style={s.rowHint}>{hint}</Text> : null}
      </View>
      {selected ? <Ionicons name="checkmark" size={22} color={c.ink} /> : null}
    </Pressable>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(24,24,27,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 24, paddingTop: 10, paddingBottom: 28, maxHeight: '85%' },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: c.track, marginBottom: 16 },
  title: { color: c.text, fontSize: 22, fontWeight: '800', letterSpacing: -0.3 },
  subtitle: { color: c.textSecondary, fontSize: 14, lineHeight: 20, marginTop: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14 },
  icon: { width: 40, height: 40, borderRadius: 20, backgroundColor: c.soft, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { color: c.text, fontSize: 17, fontWeight: '500' },
  rowHint: { color: c.textSecondary, fontSize: 14, marginTop: 2 },
});
