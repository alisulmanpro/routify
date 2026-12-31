import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { Alert, DevSettings, Image, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as Updates from 'expo-updates';
import { AppTextInput } from '../components/AppTextInput';
import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import Constants from 'expo-constants';
import { useAuth } from '../lib/auth';
import { del, fileUrl, patch, post, postFile, setTokens, ApiRequestError } from '../lib/api';
import { Screen } from '../components/Kit';
import { KeyboardAwareScrollView, useRevealOnFocus } from '../components/KeyboardAware';
import { LightButton, LightError } from '../components/LightKit';
import { AUTOFILL } from '../lib/inputs';
import { light as c, lightRadius as lr } from '../lib/theme';
import { useNav } from '../lib/nav';
import { useServiceArea } from '../lib/serviceArea';
import { NavAppSheet } from '../components/NavAppSheet';
import { OptionSheet, SheetOption } from '../components/OptionSheet';
import { ROUTE_TYPES } from './RoutePreview';
import { PRIVACY_URL, SUPPORT_URL, openWebsite } from '../lib/website';
import { saveThemeMode, saveThemePlace, themeMode, THEME_LABEL, type ThemeMode } from '../lib/themeMode';
import { loadNavPreference, NAV_APP_LABEL, saveNavPreference, type NavPreference } from '../lib/navApps';
import { setPrefs, usePrefs, VEHICLE_LABEL, type StopIdFormat, type Vehicle } from '../lib/prefs';
import { getRouteOrigin } from '../lib/location';

type IonName = ComponentProps<typeof Ionicons>['name'];

/**
 * Account (design_pref "Account"): profile (editable), settings (navigation app, units, scan vibration), support (help,
 * contact) and about. Units, Appearance, Delivery area and Help open as sheets; Support and Privacy open the website.
 */
export default function Account() {
  const { user, logout, refreshProfile } = useAuth();
  const { navigate } = useNav();
  const [passwordError, setPasswordError] = useState('');
  const [saving, setSaving] = useState(false);
  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '' });
  const { openPicker } = useServiceArea();
  const [open, setOpen] = useState<'password' | null>(null);
  const [sheet, setSheet] = useState<'units' | 'route' | 'stopIds' | 'vehicle' | 'appearance' | 'help' | 'edit' | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [profile, setProfile] = useState({ fullName: '', phone: '' });
  const [profileError, setProfileError] = useState('');
  const { units, scanFeedback, askFailReason, stopIds, vehicle } = usePrefs();
  const [navPref, setNavPref] = useState<NavPreference>('ask');
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => { void loadNavPreference().then(setNavPref); }, []);
  const chooseNav = (pref: NavPreference) => { setNavPref(pref); setNavOpen(false); void saveNavPreference(pref); };

  if (!user) return null;

  // The theme is read when the app starts, so a change needs a restart to show everywhere.
  const chooseTheme = (mode: ThemeMode) => {
    setSheet(null);
    if (mode === themeMode) return;
    if (mode === 'auto') void getRouteOrigin().then((here) => { if (here) saveThemePlace(here.latitude, here.longitude); });
    saveThemeMode(mode);
    Alert.alert('Restart to apply', `The ${THEME_LABEL[mode].toLowerCase()} appearance is saved. Restart the app to see it everywhere.`, [
      { text: 'Later', style: 'cancel' },
      { text: 'Restart now', onPress: () => { Updates.reloadAsync().catch(() => DevSettings.reload()); } },
    ]);
  };

  const changePassword = async () => {
    setSaving(true);
    setPasswordError('');
    try {
      // Changing the password signs out every session; keep this one going with the fresh tokens the API returns.
      const result = await post<{ accessToken: string; refreshToken: string }>('/auth/change-password', { ...passwords, client: 'mobile' });
      await setTokens({ accessToken: result.data.accessToken, refreshToken: result.data.refreshToken });
      setPasswords({ currentPassword: '', newPassword: '' });
      setOpen(null);
      Alert.alert('Password changed');
    } catch (err) { setPasswordError(err instanceof ApiRequestError ? err.message : 'Could not change password'); }
    finally { setSaving(false); }
  };

  const startEdit = () => { setProfile({ fullName: user.fullName, phone: user.phone || '' }); setProfileError(''); setSheet('edit'); };
  const saveProfile = async () => {
    const fullName = profile.fullName.trim();
    const phone = profile.phone.trim();
    if (fullName.length < 2) { setProfileError('Enter your name (at least 2 letters).'); return; }
    setSaving(true);
    setProfileError('');
    try {
      await patch('/auth/me', { fullName, phone: phone || null });
      await refreshProfile();
      setSheet(null);
    } catch (err) { setProfileError(err instanceof ApiRequestError ? err.message : 'Could not save your details. Check your connection and try again.'); }
    finally { setSaving(false); }
  };

  // Profile picture: cropped square on the phone, then uploaded at once (no Save needed).
  const pickPhoto = async (fromCamera: boolean) => {
    setProfileError('');
    try {
      const perm = fromCamera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) { setProfileError(fromCamera ? 'Allow camera access in your phone settings to take a photo.' : 'Allow photo access in your phone settings to choose a picture.'); return; }
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.6 };
      const result = fromCamera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      if (result.canceled || !result.assets?.[0]) return;
      setPhotoBusy(true);
      const asset = result.assets[0];
      await postFile('/auth/me/avatar', asset.uri, 'photo', asset.mimeType === 'image/png' ? 'image/png' : 'image/jpeg');
      await refreshProfile();
    } catch (err) { setProfileError(err instanceof ApiRequestError ? err.message : 'Could not upload the photo. Check your connection and try again.'); }
    finally { setPhotoBusy(false); }
  };
  const removePhoto = async () => {
    setPhotoBusy(true);
    setProfileError('');
    try { await del('/auth/me/avatar'); await refreshProfile(); }
    catch (err) { setProfileError(err instanceof ApiRequestError ? err.message : 'Could not remove the photo.'); }
    finally { setPhotoBusy(false); }
  };

  const area = user.serviceArea;
  const version = Constants.expoConfig?.version;

  return (
    <Screen style={{ backgroundColor: c.background }}>
      <StatusBar style={c.statusBar} />
      <KeyboardAwareScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 24, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        <Text style={s.title}>Account</Text>

        <View style={s.profile}>
          <Avatar user={user} size={64} />
          <View style={{ flex: 1, marginLeft: 16 }}>
            <Text style={s.name} numberOfLines={1}>{user.fullName}</Text>
            <Text style={s.role} numberOfLines={1}>Rider{area ? ` · ${area.city}` : ''}</Text>
            {/* Not in the design: the sign-in email (and phone), as before. */}
            <Text style={s.email} numberOfLines={1}>{user.email}{user.phone ? ` · ${user.phone}` : ''}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Edit your name and profile picture" onPress={startEdit} hitSlop={12}>
            <Text style={s.link}>Edit</Text>
          </Pressable>
        </View>
        <Text style={s.section}>Settings</Text>
        <Row icon="navigate-outline" label="Navigation app" value={NAV_APP_LABEL[navPref]} onPress={() => setNavOpen(true)} first />
        <Row icon="resize-outline" label="Distance units" value={units === 'km' ? 'Kilometres' : 'Miles'} onPress={() => setSheet('units')} />
        <Row icon="git-compare-outline" label="Default route type" value={ROUTE_TYPES.find((t) => t.key === user?.routePreference)?.title ?? 'Nearest first'} onPress={() => setSheet('route')} />
        <Row icon="pricetag-outline" label="Stop ID format" value={stopIds === 'modern' ? 'Modern' : 'Legacy'} onPress={() => setSheet('stopIds')} />
        <Row icon="car-outline" label="Vehicle type" value={VEHICLE_LABEL[vehicle]} onPress={() => setSheet('vehicle')} />
        <Row icon="help-circle-outline" label="Ask why a delivery failed" onPress={() => setPrefs({ askFailReason: !askFailReason })}
          right={<Switch value={askFailReason} onValueChange={(v) => setPrefs({ askFailReason: v })} trackColor={{ true: c.link, false: c.track }} thumbColor="#fff" />} />
        <Row icon="volume-medium-outline" label="Scan vibration" onPress={() => setPrefs({ scanFeedback: !scanFeedback })}
          right={<Switch value={scanFeedback} onValueChange={(v) => setPrefs({ scanFeedback: v })} trackColor={{ true: c.link, false: c.track }} thumbColor="#fff" />} />
        <Row icon="sunny-outline" label="Appearance" value={THEME_LABEL[themeMode]} onPress={() => setSheet('appearance')} />
        <Row icon="location-outline" label="Delivery area" value={area?.city || 'Not set'} onPress={() => void openPicker()} />
        <Row icon="card-outline" label="Subscription & plans" onPress={() => navigate('SubscriptionScreen')} />
        <Row icon="lock-closed-outline" label="Change password" onPress={() => setOpen(open === 'password' ? null : 'password')} expanded={open === 'password'} />
        {open === 'password' ? (
          <View style={s.panel}>
            <Field placeholder="Current password" secure value={passwords.currentPassword} onChangeText={(v) => setPasswords({ ...passwords, currentPassword: v })} autofill={AUTOFILL.password} />
            <Field placeholder="New password" secure value={passwords.newPassword} onChangeText={(v) => setPasswords({ ...passwords, newPassword: v })} autofill={AUTOFILL.newPassword} />
            <LightError text={passwordError} />
            <LightButton title="Update password" onPress={changePassword} loading={saving} disabled={!passwords.currentPassword || !passwords.newPassword} style={{ marginTop: passwordError ? 0 : 10 }} />
          </View>
        ) : null}

        <Text style={s.section}>Support</Text>
        <Row icon="help-circle-outline" label="Help" onPress={() => setSheet('help')} first />
        <Row icon="chatbubble-outline" label="Contact support" onPress={() => void openWebsite(SUPPORT_URL)} />

        <Text style={s.section}>About</Text>
        <Row icon="information-circle-outline" label="Version" value={version || '—'} first />
        <Row icon="shield-outline" label="Privacy" onPress={() => void openWebsite(PRIVACY_URL)} />

        <Pressable accessibilityRole="button" onPress={logout} style={({ pressed }) => [s.signOut, pressed && { opacity: 0.7 }]}>
          <Ionicons name="log-out-outline" size={22} color={c.danger} />
          <Text style={{ color: c.danger, fontSize: 17, fontWeight: '600' }}>Sign out</Text>
        </Pressable>
      </KeyboardAwareScrollView>
      <OptionSheet visible={sheet === 'edit'} title="Edit profile" subtitle="Your name and picture." onClose={() => setSheet(null)}>
        <View style={{ alignItems: 'center', marginTop: 14 }}>
          <Avatar user={user} size={96} />
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 14, flexWrap: 'wrap', justifyContent: 'center' }}>
            <Pressable accessibilityRole="button" onPress={() => void pickPhoto(false)} disabled={photoBusy} style={({ pressed }) => [s.chip, pressed && { opacity: 0.8 }]}>
              <Ionicons name="images-outline" size={18} color={c.text} /><Text style={s.chipText}>Choose photo</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => void pickPhoto(true)} disabled={photoBusy} style={({ pressed }) => [s.chip, pressed && { opacity: 0.8 }]}>
              <Ionicons name="camera-outline" size={18} color={c.text} /><Text style={s.chipText}>Take photo</Text>
            </Pressable>
            {user.avatarUrl ? (
              <Pressable accessibilityRole="button" onPress={() => void removePhoto()} disabled={photoBusy} style={({ pressed }) => [s.chip, pressed && { opacity: 0.8 }]}>
                <Ionicons name="trash-outline" size={18} color={c.danger} /><Text style={[s.chipText, { color: c.danger }]}>Remove</Text>
              </Pressable>
            ) : null}
          </View>
          {photoBusy ? <Text style={[s.hint, { marginTop: 8 }]}>Updating photo…</Text> : null}
        </View>
        <View style={{ marginTop: 12 }}>
          <Field placeholder="Full name" value={profile.fullName} onChangeText={(v) => setProfile({ ...profile, fullName: v })} autofill={AUTOFILL.name} />
          <Field placeholder="Phone (optional)" value={profile.phone} onChangeText={(v) => setProfile({ ...profile, phone: v })} onSubmit={saveProfile} keyboardType="phone-pad" />
          <Text style={[s.hint, { marginTop: 10 }]}>Your sign-in email ({user.email}) cannot be changed here.</Text>
          <LightError text={profileError} />
          <LightButton title="Save" onPress={saveProfile} loading={saving} disabled={profile.fullName.trim().length < 2 || photoBusy} style={{ marginTop: profileError ? 0 : 12 }} />
        </View>
      </OptionSheet>
      <OptionSheet visible={sheet === 'units'} title="Distance units" subtitle="Used for route distances and turn-by-turn directions." onClose={() => setSheet(null)}>
        <SheetOption icon="resize-outline" title="Kilometres" hint="km and metres" selected={units === 'km'} onPress={() => { setPrefs({ units: 'km' }); setSheet(null); }} />
        <SheetOption icon="resize-outline" title="Miles" hint="mi and feet" selected={units === 'mi'} onPress={() => { setPrefs({ units: 'mi' }); setSheet(null); }} />
      </OptionSheet>
      <OptionSheet visible={sheet === 'route'} title="Default route type" subtitle="New routes are ordered this way as soon as you review your stops. You can still change it for one route with Optimise route." onClose={() => setSheet(null)}>
        {ROUTE_TYPES.map((t) => (
          <SheetOption key={t.key} icon="navigate-outline" title={t.title} hint={t.text} selected={(user?.routePreference ?? 'nearest_first') === t.key}
            onPress={() => { setSheet(null); void patch('/auth/me', { routePreference: t.key }).then(() => refreshProfile()).catch((err) => Alert.alert('Could not save', err instanceof ApiRequestError ? err.message : 'Check your connection and try again.')); }} />
        ))}
      </OptionSheet>
      <OptionSheet visible={sheet === 'stopIds'} title="Stop ID format" subtitle="The number shown for each stop." onClose={() => setSheet(null)}>
        {STOP_ID_OPTIONS.map((o) => (
          <SheetOption key={o.key} icon="pricetag-outline" title={o.title} hint={o.hint} selected={stopIds === o.key} onPress={() => { setPrefs({ stopIds: o.key }); setSheet(null); }} />
        ))}
      </OptionSheet>
      <OptionSheet visible={sheet === 'vehicle'} title="Vehicle type" subtitle="Used for Google Maps directions. The stop order inside Routify does not change with it." onClose={() => setSheet(null)}>
        {(Object.keys(VEHICLE_LABEL) as Vehicle[]).map((key) => (
          <SheetOption key={key} icon={VEHICLE_ICON[key]} title={VEHICLE_LABEL[key]} selected={vehicle === key} onPress={() => { setPrefs({ vehicle: key }); setSheet(null); }} />
        ))}
      </OptionSheet>
      <OptionSheet visible={sheet === 'appearance'} title="Appearance" subtitle="Applies after the app restarts." onClose={() => setSheet(null)}>
        <SheetOption icon="partly-sunny-outline" title="Sunset to sunrise" hint="Dark after sunset, checked when the app starts" selected={themeMode === 'auto'} onPress={() => chooseTheme('auto')} />
        <SheetOption icon="phone-portrait-outline" title="System" hint="Follow your phone's setting" selected={themeMode === 'system'} onPress={() => chooseTheme('system')} />
        <SheetOption icon="sunny-outline" title="Light" selected={themeMode === 'light'} onPress={() => chooseTheme('light')} />
        <SheetOption icon="moon-outline" title="Dark" selected={themeMode === 'dark'} onPress={() => chooseTheme('dark')} />
      </OptionSheet>
      <OptionSheet visible={sheet === 'help'} title="Help" subtitle="Answers to common questions." onClose={() => setSheet(null)}>
        {HELP.map((item) => (
          <View key={item.q} style={{ marginTop: 14 }}>
            <Text style={s.helpQ}>{item.q}</Text>
            <Text style={s.hint}>{item.a}</Text>
          </View>
        ))}
        <Pressable accessibilityRole="button" onPress={() => void openWebsite(SUPPORT_URL)} style={{ marginTop: 20 }}>
          <Text style={s.link}>Still stuck? Contact support</Text>
        </Pressable>
      </OptionSheet>
      <NavAppSheet visible={navOpen} mode="setting" current={navPref} onPick={(app) => chooseNav(app)} onAsk={() => chooseNav('ask')} onClose={() => setNavOpen(false)} />
    </Screen>
  );
}

const STOP_ID_OPTIONS: { key: StopIdFormat; title: string; hint: string }[] = [
  { key: 'modern', title: 'Modern (A1, A2, A3)', hint: 'Follows the route order and stays the same once the route is started.' },
  { key: 'legacy', title: 'Legacy (1, 2, 3)', hint: 'Numbered as you add stops. Optimising does not change them.' },
];
const VEHICLE_ICON: Record<Vehicle, IonName> = { car: 'car-outline', van: 'bus-outline', bicycle: 'bicycle-outline', lorry: 'cube-outline', scooter: 'speedometer-outline' };

const HELP: { q: string; a: string }[] = [
  { q: 'How do I add a route?', a: 'On Home tap New route, pick the day and a name, then add the stops by typing an address or Eircode, scanning a parcel label, speaking it, or importing a file. Review the stops and tap Preview route.' },
  { q: 'How do I change the order of the stops?', a: 'On Review stops use the arrows beside a stop to move it up or down, or tap Optimise route to let Routify order them.' },
  { q: 'How do I rename or delete a route?', a: 'Open the route from Home and use Rename or Delete route under the stop list. A route that has started cannot be deleted.' },
  { q: 'How do I add more stops to a route?', a: 'Open the planned route and tap Add stops. Add the new stops, then review and plan the route again.' },
  { q: 'Which app gives me directions?', a: 'Choose Google Maps, Waze or Routify map under Settings > Navigation app, or leave it on Ask every time to be asked when you tap Start navigation.' },
  { q: 'A stop is not found on the map', a: 'Open Review stops, check the address or Eircode, or drop a pin on the map for that stop. Stops marked Approximate location may be a few doors out.' },
  { q: 'Will my stops be saved if I lose signal?', a: 'Yes. Stops you add offline wait on the phone and are sent when you are back online. The banner on Home shows when something is still waiting.' },
  { q: 'How do I change my plan or cancel?', a: 'Open Subscription & plans. Free trials and plans are managed through Google Play or the App Store.' },
];

function Row({ icon, label, value, right, onPress, disabled, first, expanded }: {
  icon: IonName; label: string; value?: string; right?: ReactNode; onPress?: () => void; disabled?: boolean; first?: boolean; expanded?: boolean;
}) {
  const tappable = !!onPress && !disabled;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} disabled={!tappable} style={({ pressed }) => [s.row, !first && s.divider, pressed && { opacity: 0.7 }]} accessibilityState={{ disabled: !!disabled, expanded }}>
      <Ionicons name={icon} size={24} color={disabled ? c.placeholder : c.text} />
      <Text style={[s.rowLabel, disabled && { color: c.placeholder }]} numberOfLines={1}>{label}</Text>
      {value ? <Text style={[s.rowValue, disabled && { color: c.placeholder }]} numberOfLines={1}>{value}</Text> : null}
      {right ?? (onPress || value === undefined ? <Ionicons name={expanded ? 'chevron-up' : 'chevron-forward'} size={20} color={c.placeholder} style={{ marginLeft: 8, opacity: disabled ? 0.5 : 1 }} /> : null)}
    </Pressable>
  );
}

function Avatar({ user, size }: { user: { fullName: string; avatarUrl?: string | null }; size: number }) {
  const box = { width: size, height: size, borderRadius: size / 2 };
  if (user.avatarUrl) return <Image source={{ uri: fileUrl(user.avatarUrl) }} style={[box, { backgroundColor: c.linkBg }]} accessibilityLabel="Profile picture" />;
  return <View style={[s.avatar, box]}><Text style={[s.avatarText, { fontSize: size * 0.4 }]}>{user.fullName.slice(0, 1).toUpperCase()}</Text></View>;
}

function Field({ placeholder, value, onChangeText, onSubmit, secure, autofill, keyboardType }: {
  placeholder: string; value: string; onChangeText: (v: string) => void; onSubmit?: () => void; secure?: boolean; autofill?: object; keyboardType?: 'default' | 'phone-pad';
}) {
  const reveal = useRevealOnFocus();
  return (
    <AppTextInput value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={c.placeholder} style={s.field}
      secureTextEntry={secure} keyboardType={keyboardType} autoCapitalize={secure ? 'none' : 'words'} autoCorrect={!secure} {...autofill}
      returnKeyType="done" onSubmitEditing={onSubmit} onFocus={reveal} />
  );
}

const s = StyleSheet.create({
  title: { color: c.text, fontSize: 32, fontWeight: '800', letterSpacing: -0.5, marginBottom: 8 },
  profile: { flexDirection: 'row', alignItems: 'center', marginTop: 16, marginBottom: 8 },
  avatar: { width: 64, height: 64, borderRadius: 32, backgroundColor: c.linkBg, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: c.link, fontSize: 26, fontWeight: '700' },
  name: { color: c.text, fontSize: 20, fontWeight: '700' },
  role: { color: c.textSecondary, fontSize: 15, marginTop: 3 },
  email: { color: c.placeholder, fontSize: 13, marginTop: 2 },
  link: { color: c.link, fontSize: 16, fontWeight: '600' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 999, backgroundColor: c.soft },
  chipText: { color: c.text, fontSize: 14, fontWeight: '600' },
  helpQ: { color: c.text, fontSize: 15, fontWeight: '600', marginBottom: 3 },
  section: { color: c.textSecondary, fontSize: 15, fontWeight: '600', marginTop: 28, marginBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 16 },
  divider: { borderTopWidth: 1, borderTopColor: c.border },
  rowLabel: { flex: 1, color: c.text, fontSize: 17 },
  rowValue: { color: c.textSecondary, fontSize: 16, maxWidth: '45%' },
  panel: { paddingBottom: 16 },
  hint: { color: c.textSecondary, fontSize: 14, lineHeight: 20 },
  field: { minHeight: 50, borderRadius: lr.field, borderWidth: 1, borderColor: c.border, paddingHorizontal: 16, color: c.text, fontSize: 16, marginTop: 10 },
  signOut: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 28, paddingVertical: 16, borderTopWidth: 1, borderTopColor: c.border },
});
