import { useEffect, type ComponentType } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Sentry from '@sentry/react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { API_URL_PROBLEM } from '../lib/api';
import { API_URL_PROBLEM_CODE } from '../lib/config';
import { light as c } from '../lib/theme';

/**
 * Wraps the app: if the release build has no usable https API address (see lib/config.ts) the app shows a clear
 * message instead of opening and failing every request. Reported to Sentry so the broken build is noticed.
 */
export function withConfigGate<P extends object>(App: ComponentType<P>) {
  return function ConfigGate(props: P) {
    if (!API_URL_PROBLEM) return <App {...props} />;
    return <ConfigProblemScreen code={API_URL_PROBLEM_CODE[API_URL_PROBLEM]} />;
  };
}

function ConfigProblemScreen({ code }: { code: string }) {
  useEffect(() => { Sentry.captureMessage(`App misconfigured: ${code}`, 'fatal'); }, [code]);
  return (
    <SafeAreaProvider>
      <SafeAreaView style={s.screen}>
        <View style={s.body}>
          <View style={s.mark}><Ionicons name="warning-outline" size={56} color={c.ink} /></View>
          <Text style={s.title} accessibilityRole="header">This app is not set up correctly</Text>
          <Text style={s.text}>Update the app from the store. If this keeps happening, contact support and quote this code.</Text>
          <Text style={s.code} selectable>{code}</Text>
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.background, paddingHorizontal: 24, paddingBottom: 24 },
  body: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  mark: { width: 96, height: 96, borderRadius: 48, backgroundColor: c.soft, alignItems: 'center', justifyContent: 'center', marginBottom: 24 },
  title: { color: c.text, fontSize: 24, fontWeight: '700', textAlign: 'center' },
  text: { color: c.textSecondary, fontSize: 16, lineHeight: 22, textAlign: 'center', marginTop: 12 },
  code: { color: c.textSecondary, fontSize: 14, marginTop: 16, letterSpacing: 1 },
});
