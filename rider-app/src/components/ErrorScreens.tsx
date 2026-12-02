import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNav } from '../lib/nav';
import { light as c } from '../lib/theme';
import { LightButton } from './LightKit';

type Props = { error: Error; reset: () => void };

function Layout({ children }: { children: React.ReactNode }) {
  return (
    <SafeAreaView style={s.screen}>
      <View style={s.body}>
        <View style={s.mark}><Ionicons name="alert-circle-outline" size={56} color={c.ink} /></View>
        <Text style={s.title} accessibilityRole="header">Something went wrong</Text>
        <Text style={s.text}>This screen could not open. Your saved deliveries are safe. Try again, or go back to Home.</Text>
      </View>
      {children}
    </SafeAreaView>
  );
}

/** Shown in place of one screen (inside the navigator): try again, or go back to the Home tab. */
export function ScreenErrorFallback({ reset }: Props) {
  const { tab, resetTab, switchTab } = useNav();
  const goHome = () => { resetTab(tab); switchTab('home'); reset(); };
  return (
    <Layout>
      <LightButton title="Try again" onPress={reset} style={{ alignSelf: 'stretch' }} />
      <LightButton title="Back to Home" variant="outline" onPress={goHome} style={{ alignSelf: 'stretch', marginTop: 12 }} />
    </Layout>
  );
}

/** Last resort around the whole app (outside navigation): no navigation hooks, only a retry. */
export function RootErrorFallback({ reset }: Props) {
  return (
    <Layout>
      <LightButton title="Try again" onPress={reset} style={{ alignSelf: 'stretch' }} />
    </Layout>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.background, paddingHorizontal: 24, paddingBottom: 24 },
  body: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  mark: { width: 96, height: 96, borderRadius: 48, backgroundColor: c.soft, alignItems: 'center', justifyContent: 'center', marginBottom: 24 },
  title: { color: c.text, fontSize: 24, fontWeight: '700', textAlign: 'center' },
  text: { color: c.textSecondary, fontSize: 16, lineHeight: 22, textAlign: 'center', marginTop: 12 },
});
