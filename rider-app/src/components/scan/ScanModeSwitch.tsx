import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useScanTopInset } from './useScanTopInset';
import { SCRIM_DARK } from './scanTheme';

/** A small tab switch under the scanner's top bar (the sheet scan: Eircodes | Addresses). */
export default function ScanModeSwitch<T extends string>({ items, value, onChange }: {
  items: readonly { key: T; label: string }[]; value: T; onChange: (key: T) => void;
}) {
  const topInset = useScanTopInset();
  return (
    <View style={[s.switch, { top: topInset + 58 }]} accessibilityRole="tablist">
      {items.map((item) => (
        <Pressable key={item.key} onPress={() => onChange(item.key)} style={[s.item, value === item.key && s.on]} accessibilityRole="tab" accessibilityState={{ selected: value === item.key }}>
          <Text style={{ color: value === item.key ? '#000000' : '#fff', fontWeight: '800', fontSize: 14 }}>{item.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  switch: { position: 'absolute', alignSelf: 'center', flexDirection: 'row', padding: 4, borderRadius: 999, backgroundColor: SCRIM_DARK },
  item: { paddingHorizontal: 18, paddingVertical: 8, borderRadius: 999 },
  on: { backgroundColor: '#FFFFFF' },
});
