import { Text, View } from 'react-native';
import { light as c } from '../lib/theme';
import type { AreaMapProps } from './AreaMap.native';

/** Areas are drawn with a finger on the native map; the web build has none. */
export default function AreaMap(_props: AreaMapProps) {
  return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: c.textSecondary }}>Drawing areas is available in the phone app.</Text></View>;
}
