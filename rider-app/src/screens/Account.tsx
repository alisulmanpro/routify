import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { AppTextInput } from '../components/AppTextInput';
import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import Constants from 'expo-constants';
import { useAuth } from '../lib/auth';
import { get, patch, post, setTokens, ApiRequestError } from '../lib/api';
import type { PublicConfig } from '../lib/types';
import { Screen } from '../components/Kit';
import { KeyboardAwareScrollView, useRevealOnFocus } from '../components/KeyboardAware';
import { LightButton, LightError } from '../components/LightKit';
import { AUTOFILL } from '../lib/inputs';
import { light as c, lightRadius as lr } from '../lib/theme';
import { useNav } from '../lib/nav';
import { useServiceArea } from '../lib/serviceArea';
import { NavAppSheet } from '../components/NavAppSheet';
import { loadNavPreference, NAV_APP_LABEL, saveNavPreference, type NavPreference } from '../lib/navApps';
import { setPrefs, usePrefs } from '../lib/prefs';

type IonName = ComponentProps<typeof Ionicons>['name'];

/**
 * Account (design_pref "Account"): profile (editable), settings (navigation app, units, scan vibration), support (help,
 * contact) and about. Appearance is shown but fixed to Light: the app has no dark theme yet.
 */
export default function Account() {
  const { user, logout, refreshProfile } = useAuth();
  const { navigate } = useNav();
  const [error, setError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [saving, setSaving] = useState(false);
  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '' });
  const [cityInput, setCityInput] = useState('');
  const [detecting, setDetecting] = useState(false);
  const { checkNow } = useServiceArea();
  const [open, setOpen] = useState<'area' | 'password' | 'help' | null>(null);
  const [editing, setEditing] = useState(false);
  const [profile, setProfile] = useState({ fullName: '', phone: '' });
  const [profileError, setProfileError] = useState('');
  const { units, scanFeedback } = usePrefs();
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [navPref, setNavPref] = useState<NavPreference>('ask');
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => { void loadNavPreference().then(setNavPref); }, []);
  const chooseNav = (pref: NavPreference) => { setNavPref(pref); setNavOpen(false); void saveNavPreference(pref); };
  useEffect(() => { get<PublicConfig>('/config').then((res) => setConfig(res.data)).catch(() => {}); }, []);

  if (!user) return null;

  const updateField = async (patchBody: Record<string, unknown>) => {
    setSaving(true);
    setError('');
    try { await patch('/auth/me', patchBody); await refreshProfile(); }
    catch (err) { setError(err instanceof ApiRequestError ? err.message : 'Could not save'); }
    finally { setSaving(false); }
  };

  const saveCity = async () => {
    const city = cityInput.trim();
    if (!city) return;
    await updateField({ city });
    setCityInput('');
  };

  const detectCity = async () => {
    setDetecting(true);
    try { await checkNow(); } finally { setDetecting(false); }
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

  const startEdit = () => { setProfile({ fullName: user.fullName, phone: user.phone || '' }); setProfileError(''); setEditing(true); };
  const saveProfile = async () => {
    const fullName = profile.fullName.trim();
    const phone = profile.phone.trim();
    if (fullName.length < 2) { setProfileError('Enter your name (at least 2 letters).'); return; }
    setSaving(true);
    setProfileError('');
    try {
      await patch('/auth/me', { fullName, phone: phone || null });
      await refreshProfile();
      setEditing(false);
    } catch (err) { setProfileError(err instanceof ApiRequestError ? err.message : 'Could not save your details. Check your connection and try again.'); }
    finally { setSaving(false); }
  };

  const area = user.serviceArea;
  const version = Constants.expoConfig?.version;

  return (
    <Screen style={{ backgroundColor: c.background }}>
      <StatusBar style="dark" />
      <KeyboardAwareScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 24, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        <Text style={s.title}>Account</Text>
        <LightError text={error} />

        <View style={s.profile}>
          <View style={s.avatar}><Text style={s.avatarText}>{user.fullName.slice(0, 1).toUpperCase()}</Text></View>
          <View style={{ flex: 1, marginLeft: 16 }}>
            <Text style={s.name} numberOfLines={1}>{user.fullName}</Text>
            <Text style={s.role} numberOfLines={1}>Rider{area ? ` · ${area.city}` : ''}</Text>
            {/* Not in the design: the sign-in email (and phone), as before. */}
            <Text style={s.email} numberOfLines={1}>{user.email}{user.phone ? ` · ${user.phone}` : ''}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={editing ? 'Cancel editing your details' : 'Edit your details'} onPress={() => (editing ? setEditing(false) : startEdit())} hitSlop={12}>
            <Text style={s.link}>{editing ? 'Cancel' : 'Edit'}</Text>
          </Pressable>
        </View>
        {editing ? (
          <View style={s.panel}>
            <Field placeholder="Full name" value={profile.fullName} onChangeText={(v) => setProfile({ ...profile, fullName: v })} autofill={AUTOFILL.name} />
            <Field placeholder="Phone (optional)" value={profile.phone} onChangeText={(v) => setProfile({ ...profile, phone: v })} onSubmit={saveProfile} keyboardType="phone-pad" />
            <Text style={s.hint}>Your sign-in email ({user.email}) cannot be changed here.</Text>
            <LightError text={profileError} />
            <LightButton title="Save" onPress={saveProfile} loading={saving} disabled={profile.fullName.trim().length < 2} style={{ marginTop: profileError ? 0 : 10 }} />
          </View>
        ) : null}

        <Text style={s.section}>Settings</Text>
        <Row icon="navigate-outline" label="Navigation app" value={NAV_APP_LABEL[navPref]} onPress={() => setNavOpen(true)} first />
        <Row icon="resize-outline" label="Distance units" value={units === 'km' ? 'Kilometres' : 'Miles'} onPress={() => setPrefs({ units: units === 'km' ? 'mi' : 'km' })} />
        <Row icon="volume-medium-outline" label="Scan vibration" onPress={() => setPrefs({ scanFeedback: !scanFeedback })}
          right={<Switch value={scanFeedback} onValueChange={(v) => setPrefs({ scanFeedback: v })} trackColor={{ true: c.link, false: c.track }} thumbColor="#fff" />} />
        {/* Not changeable yet: the app only has the light theme. */}
        <Row icon="sunny-outline" label="Appearance" value="Light" disabled />
        {/* Not in the design: the existing account settings. */}
        <Row icon="location-outline" label="Delivery area" value={area?.city || 'Not set'} onPress={() => setOpen(open === 'area' ? null : 'area')} expanded={open === 'area'} />
        {open === 'area' ? (
          <View style={s.panel}>
            <Text style={s.hint}>Customer addresses are searched in this area{area ? ` (${area.source === 'gps' ? 'from your location' : 'set by you'})` : ''}.</Text>
            <LightButton title="Use my current location" variant="outline" icon={detecting ? undefined : <Ionicons name="navigate-outline" size={20} color={c.text} />} onPress={detectCity} loading={detecting} disabled={saving} style={{ marginTop: 12 }} />
            <Field placeholder="Or type a city, e.g. Cork" value={cityInput} onChangeText={setCityInput} onSubmit={saveCity} />
            <LightButton title="Save city" onPress={saveCity} loading={saving && !!cityInput.trim()} disabled={!cityInput.trim() || saving} style={{ marginTop: 10 }} />
          </View>
        ) : null}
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
        <Row icon="help-circle-outline" label="Help" onPress={() => setOpen(open === 'help' ? null : 'help')} expanded={open === 'help'} first />
        {open === 'help' ? (
          <View style={s.panel}>
            {HELP.map((item) => (
              <View key={item.q} style={{ marginTop: 14 }}>
                <Text style={s.helpQ}>{item.q}</Text>
                <Text style={s.hint}>{item.a}</Text>
              </View>
            ))}
          </View>
        ) : null}
        {/* Riders are independent (no manager); this emails the platform's support address. */}
        <Row icon="chatbubble-outline" label="Contact support" onPress={() => { if (config?.supportEmail) void Linking.openURL(`mailto:${config.supportEmail}`); }} disabled={!config?.supportEmail} />

        <Text style={s.section}>About</Text>
        <Row icon="information-circle-outline" label="Version" value={version || '—'} first />
        <Row icon="shield-outline" label="Privacy" onPress={() => { if (config?.privacyUrl) void Linking.openURL(config.privacyUrl); }} disabled={!config?.privacyUrl} />

        <Pressable accessibilityRole="button" onPress={logout} style={({ pressed }) => [s.signOut, pressed && { opacity: 0.7 }]}>
          <Ionicons name="log-out-outline" size={22} color={c.danger} />
          <Text style={{ color: c.danger, fontSize: 17, fontWeight: '600' }}>Sign out</Text>
        </Pressable>
      </KeyboardAwareScrollView>
      <NavAppSheet visible={navOpen} mode="setting" current={navPref} onPick={(app) => chooseNav(app)} onAsk={() => chooseNav('ask')} onClose={() => setNavOpen(false)} />
    </Screen>
  );
}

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
