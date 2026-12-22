import { useCallback, useMemo, useState } from 'react';
import { useScanTopInset } from './useScanTopInset';
import { ActivityIndicator, Image, Linking, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { Camera, useCameraDevice, useCameraPermission, usePhotoOutput, type TorchMode } from 'react-native-vision-camera';
import { PhotoRecognizer } from 'react-native-vision-camera-ocr-plus';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { containFit, continuesAddress, photoAddressLines, photoEircodes, photoLines, pickAddress, type Box, type PickedAddress } from '../../lib/scan/photoLines';
import { premiumRadius as r } from '../../lib/theme';
import { scanPalette as c, SCRIM, SCRIM_DARK, SCRIM_PANEL } from './scanTheme';
import { PButton } from '../Premium';

// Photo settings must be constants: a new object makes the camera set its session up again. 1440 × 1920 is sharp
// enough for small print on a label and still quick to read (a 12 MP photo is several times slower, worst on iPhone).
const PHOTO_RESOLUTION = { width: 1440, height: 1920 };
// "speed" skips the camera's slow multi-frame noise cleaning, which is most of the wait after the shutter on an iPhone;
// the text reader does not need it.
const PHOTO_PRIORITY = 'speed';

// Torch calls the camera cancels when it stops are harmless (the Eircode scanner ignores them the same way).
const onCameraError = (err: Error) => { if (__DEV__) console.log('[address scan] camera:', err.message); };

/** Something the rider can tap in the photo: a line of text (address) or one Eircode (sheet). */
type Item = { id: string; text: string; box: Box };
type Photo = { uri: string; width: number; height: number; items: Item[] };

type Props = {
  onTypeInstead: () => void;
  onClose: () => void;
  /** The Eircode / Address switch, drawn under the top bar. */
  modeSwitch: React.ReactNode;
} & (
  /** One address: the rider taps its lines; the text (or the Eircode among them) is handed back. */
  | { kind: 'address'; onPicked: (picked: PickedAddress) => void }
  /** A sheet of Eircodes: every code gets a box, the rider taps the ones to add (or Select all). */
  | { kind: 'eircodes'; onEircodes: (codes: string[]) => void }
  /** A sheet of addresses: every address line gets a box (its Eircode left out), the rider taps the ones to add (or Select all). */
  | { kind: 'addresses'; onAddresses: (addresses: string[]) => void }
);

/**
 * Address scanner: the rider takes one photo, every line of text in it gets a box, and the rider taps the lines that
 * make up the address (one line out of a page of addresses, or the 2-3 lines of a label). Nothing is guessed: the
 * chosen text goes to the address field, where the map search and its checks take over.
 */
export default function AddressScan(props: Props) {
  const topInset = useScanTopInset();
  const { kind, onTypeInstead, onClose, modeSwitch } = props;
  const device = useCameraDevice('back');
  const { hasPermission, canRequestPermission, requestPermission } = useCameraPermission();
  const photoOutput = usePhotoOutput({ targetResolution: PHOTO_RESOLUTION, containerFormat: 'jpeg', qualityPrioritization: PHOTO_PRIORITY });
  const outputs = useMemo(() => [photoOutput], [photoOutput]);
  const [started, setStarted] = useState(false);
  const onStarted = useCallback(() => setStarted(true), []);
  const onStopped = useCallback(() => setStarted(false), []);
  const [torch, setTorch] = useState(false);
  const [reading, setReading] = useState(false);
  // The picture just taken, shown at once while its text is read behind it (like a chat app showing the photo while it sends).
  const [preview, setPreview] = useState<string | null>(null);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const [view, setView] = useState({ width: 0, height: 0 });

  const take = async () => {
    setReading(true);
    setError('');
    try {
      const shot = await photoOutput.capturePhotoToFile({ flashMode: 'off', enableShutterSound: false }, {});
      // The picture is on screen now, with a "Reading…" note; the camera file only says "rotate me" in its EXIF, which an Image honours.
      setPreview(`file://${shot.filePath}`);
      // Drawn upright and saved again: the camera file may only say "rotate me" (EXIF), which the text reader on
      // Android ignores; the saved copy's pixels, size and boxes all match what is shown.
      const upright = await (await ImageManipulator.manipulate(`file://${shot.filePath}`).renderAsync()).saveAsync({ compress: 0.9, format: SaveFormat.JPEG });
      const result = await PhotoRecognizer({ uri: upright.uri });
      const items: Item[] = kind === 'address' ? photoLines(result)
        : kind === 'addresses' ? photoAddressLines(result)
          : photoEircodes(result).map((code) => ({ id: code.id, text: code.eircode, box: code.box }));
      setChosen(new Set());
      setPhoto({ uri: upright.uri, width: upright.width, height: upright.height, items });
      if (!items.length) {
        setError(kind === 'address' ? 'No text found. Hold the phone closer and steady, or turn on the torch.'
          : kind === 'addresses' ? 'No addresses found. Hold the phone closer so the text is sharp, or turn on the torch.'
            : 'No Eircodes found. Hold the phone closer so the codes are sharp, or turn on the torch.');
      }
    } catch (err) {
      if (__DEV__) console.warn('[address scan]', err);
      setError('Could not read the photo. Try again.');
    } finally {
      setReading(false);
      setPreview(null);
    }
  };

  const retake = () => { setPhoto(null); setChosen(new Set()); setError(''); };
  const toggle = (id: string) => {
    // One address at a time: a line far from the ones already chosen starts a new address instead of joining them.
    if (kind === 'address' && photo && !chosen.has(id) && !continuesAddress(photo.items, chosen, id)) {
      setChosen(new Set([id]));
      setError('That is a different address, so the earlier lines were cleared. Pick one address at a time.');
      return;
    }
    setError('');
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const picked = photo && kind === 'address' ? pickAddress(photo.items, chosen) : null;
  // Sheet (Eircodes or addresses): what was picked, in the order it appears on the sheet.
  const sheet = kind !== 'address';
  const noun = kind === 'addresses' ? 'addresses' : 'Eircodes';
  const codes = photo && sheet ? photo.items.filter((item) => chosen.has(item.id)).map((item) => item.text) : [];
  const allChosen = !!photo && photo.items.length > 0 && chosen.size === photo.items.length;
  const finish = () => {
    if (props.kind === 'address') { if (picked) props.onPicked(picked); return; }
    if (!codes.length) return;
    if (props.kind === 'addresses') props.onAddresses(codes); else props.onEircodes(codes);
  };
  const onLayout = (e: LayoutChangeEvent) => setView({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height });
  const fit = photo && view.width ? containFit(photo, view) : null;
  const torchMode: TorchMode | undefined = started && !photo ? (torch ? 'on' : 'off') : undefined;

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      {!hasPermission ? (
        <View style={[StyleSheet.absoluteFill, s.center, { padding: 24, backgroundColor: c.background }]}>
          <Ionicons name="camera-outline" size={34} color={c.textMuted} />
          <Text style={{ color: c.text, fontWeight: '800', fontSize: 16, marginTop: 10 }}>Camera access is off</Text>
          <PButton mono title={canRequestPermission ? 'Allow camera' : 'Open settings'} icon={canRequestPermission ? 'camera' : 'settings-outline'}
            onPress={() => void (canRequestPermission ? requestPermission() : Linking.openSettings())} style={{ marginTop: 16, alignSelf: 'stretch' }} />
          <PButton mono title="Type it instead" icon="create-outline" variant="secondary" onPress={onTypeInstead} style={{ marginTop: 10, alignSelf: 'stretch' }} />
        </View>
      ) : !device ? (
        <View style={[StyleSheet.absoluteFill, s.center]}><Text style={{ color: c.textSecondary }}>No camera found on this phone.</Text></View>
      ) : photo ? (
        // The photo with a box on every line. Tapping a box adds that line to the address (tap again to remove it).
        <View style={StyleSheet.absoluteFill} onLayout={onLayout}>
          <Image source={{ uri: photo.uri }} style={StyleSheet.absoluteFill} resizeMode="contain" accessibilityLabel="Photo of the address label" />
          {fit ? photo.items.map((line) => {
            const on = chosen.has(line.id);
            return (
              <Pressable key={line.id} onPress={() => toggle(line.id)} hitSlop={4} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={line.text}
                style={[s.line, on && s.lineOn, {
                  left: fit.left + line.box.left * fit.scale - 3, top: fit.top + line.box.top * fit.scale - 3,
                  width: line.box.width * fit.scale + 6, height: line.box.height * fit.scale + 6,
                }]} />
            );
          }) : null}
        </View>
      ) : preview ? (
        <Image source={{ uri: preview }} style={StyleSheet.absoluteFill} resizeMode="contain" accessibilityLabel="Photo being read" />
      ) : (
        <Camera style={StyleSheet.absoluteFill} device={device} isActive outputs={outputs} torchMode={torchMode}
          onStarted={onStarted} onStopped={onStopped} onError={onCameraError} resizeMode="cover" enableNativeTapToFocusGesture />
      )}

      <View style={[s.top, { paddingTop: topInset }]}>
        <Text style={s.title}>{kind === 'address' ? 'Scan address' : kind === 'addresses' ? 'Scan address sheet' : 'Scan Eircode sheet'}</Text>
        {hasPermission && device?.hasTorch && !photo && !preview ? (
          <Pressable accessibilityRole="button" onPress={() => setTorch((t) => !t)} disabled={!started} hitSlop={8} style={[s.round, !started && { opacity: 0.5 }]} accessibilityLabel={torch ? 'Torch off' : 'Torch on'}>
            <Ionicons name={torch ? 'flash' : 'flash-outline'} size={18} color={'#fff'} />
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" onPress={onClose} hitSlop={10} style={s.round} accessibilityLabel="Close"><Ionicons name="close" size={20} color="#fff" /></Pressable>
      </View>
      {modeSwitch}

      {reading ? (
        <View pointerEvents="none" style={s.busy}>
          <View style={s.busyCard}>
            <ActivityIndicator color="#fff" />
            <Text style={s.busyText}>{preview ? 'Reading the text…' : 'Taking the photo…'}</Text>
          </View>
        </View>
      ) : null}

      <View style={s.bottom}>
        {error ? (
          <View style={s.note}>
            <MaterialCommunityIcons name="information-outline" size={18} color={c.warning} />
            <Text style={s.noteText}>{error}</Text>
          </View>
        ) : null}
        {photo ? (
          <>
            {kind === 'address' ? (
              <View style={s.note}>
                <MaterialCommunityIcons name={picked ? 'map-marker-outline' : 'gesture-tap'} size={18} color="#fff" />
                <Text style={s.noteText} numberOfLines={3}>
                  {picked ? (picked.kind === 'eircode' ? `Eircode ${picked.eircode}` : picked.text) : 'Tap the lines of the address you want to add.'}
                </Text>
              </View>
            ) : photo.items.length ? (
              <View style={s.note}>
                <MaterialCommunityIcons name={codes.length ? 'checkbox-multiple-marked-outline' : 'gesture-tap'} size={18} color="#fff" />
                <Text style={s.noteText} numberOfLines={3}>
                  {codes.length ? `${codes.length} of ${photo.items.length} picked: ${codes.join(', ')}` : `${photo.items.length} ${noun} found. Tap the ones to add.`}
                </Text>
                <Pressable accessibilityRole="button" onPress={() => setChosen(allChosen ? new Set() : new Set(photo.items.map((item) => item.id)))} hitSlop={8}>
                  <Text style={s.link}>{allChosen ? 'Clear' : 'Select all'}</Text>
                </Pressable>
              </View>
            ) : null}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <PButton mono title="Retake" icon="camera-reverse-outline" variant="secondary" onPress={retake} style={{ flex: 1 }} />
              <PButton mono
                title={sheet ? `Add ${codes.length || ''} stop${codes.length === 1 ? '' : 's'}`.replace('  ', ' ') : picked?.kind === 'eircode' ? 'Use Eircode' : 'Use address'}
                icon="checkmark" disabled={sheet ? !codes.length : !picked} onPress={finish} style={{ flex: 1 }} />
            </View>
          </>
        ) : hasPermission && device && !preview ? (
          <>
            <Text style={s.hint}>{kind === 'address' ? 'Fit the address in view, hold steady, then take the photo.' : 'Fit the whole sheet in view, hold steady, then take the photo.'}</Text>
            <Pressable onPress={() => void take()} disabled={!started || reading} style={({ pressed }) => [s.shutter, (pressed || reading) && { opacity: 0.7 }]}
              accessibilityRole="button" accessibilityLabel="Take photo">
              {reading ? <ActivityIndicator color="#000" /> : <View style={s.shutterInner} />}
            </Pressable>
            <Pressable accessibilityRole="button" onPress={onTypeInstead} hitSlop={6}><Text style={s.link}>Type it instead</Text></Pressable>
          </>
        ) : null}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  top: { position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 12, backgroundColor: SCRIM },
  title: { flex: 1, color: '#fff', fontSize: 18, fontWeight: '800' },
  round: { width: 38, height: 38, borderRadius: 19, backgroundColor: SCRIM_DARK, alignItems: 'center', justifyContent: 'center' },
  line: { position: 'absolute', borderWidth: 2, borderColor: 'rgba(255,255,255,0.85)', borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.08)' },
  lineOn: { borderColor: '#FFFFFF', borderWidth: 3, backgroundColor: 'rgba(255,255,255,0.32)' },
  bottom: { position: 'absolute', left: 16, right: 16, bottom: 36, gap: 12, alignItems: 'stretch' },
  note: { flexDirection: 'row', gap: 10, padding: 14, borderRadius: r.medium, backgroundColor: SCRIM_PANEL, borderWidth: 1, borderColor: c.border },
  noteText: { flex: 1, color: '#fff', fontSize: 14, fontWeight: '700', lineHeight: 19 },
  hint: { color: '#fff', fontSize: 15, fontWeight: '800', textAlign: 'center', textShadowColor: '#000', textShadowRadius: 6 },
  shutter: { alignSelf: 'center', width: 74, height: 74, borderRadius: 37, borderWidth: 4, borderColor: '#fff', alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.25)' },
  shutterInner: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#fff' },
  link: { color: '#fff', fontWeight: '800', fontSize: 14, textAlign: 'center' },
  busy: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' },
  busyCard: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 14, borderRadius: r.medium, backgroundColor: SCRIM_PANEL, borderWidth: 1, borderColor: c.border },
  busyText: { color: '#fff', fontSize: 15, fontWeight: '800' },
});
