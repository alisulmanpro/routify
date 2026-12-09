import { Platform, StatusBar } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * Top padding for the scanner's header (title, torch, close). The camera screens are full-screen Modals drawn under the
 * status bar, so a fixed number left Close and torch beneath the clock on Android. Uses the real safe-area inset, with
 * the status bar's height as the floor for when the Modal reports 0.
 */
export function useScanTopInset(): number {
  const { top } = useSafeAreaInsets();
  const floor = Platform.OS === 'android' ? StatusBar.currentHeight ?? 24 : 44;
  return Math.max(top, floor) + 10;
}
