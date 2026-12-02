import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from '../components/KeyboardAware';
import { useAuth } from '../lib/auth';
import { ApiRequestError, API_URL, get, post } from '../lib/api';
import type { PublicConfig } from '../lib/types';
import { StatusBar } from 'expo-status-bar';
import { Screen } from '../components/Kit';
import { GoogleButton, LightBrand, LightButton, LightDivider, LightError, LightField } from '../components/LightKit';
import { AUTOFILL } from '../lib/inputs';
import { CODE_LENGTH, RESEND_SECONDS, detailsProblem, onlyCodeDigits, passwordProblem, stepAfterDetails, stepBefore, type SignupStartResult, type SignupStep } from '../lib/signupFlow';
import { light as c } from '../lib/theme';

const errorText = (err: unknown, fallback: string) =>
  err instanceof ApiRequestError ? err.message : err instanceof TypeError ? `Could not connect to ${API_URL}. Check your internet connection.` : fallback;

/** Name + email → 6-digit code emailed to the rider → password. When the server needs no code the middle step is skipped. */
export default function Register({ onGoLogin }: { onGoLogin: () => void }) {
  const { register } = useAuth();
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [step, setStep] = useState<SignupStep>('details');
  const [verificationRequired, setVerificationRequired] = useState(true);
  const [expiresInMinutes, setExpiresInMinutes] = useState(15);
  const [form, setForm] = useState({ fullName: '', email: '', password: '', confirmPassword: '' });
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));
  const email = form.email.trim();
  const minLength = config?.minPasswordLength || 8;

  useEffect(() => { get<PublicConfig>('/config').then((res) => setConfig(res.data)).catch(() => {}); }, []);
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const act = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError('');
    try { await action(); } catch (err) { setError(errorText(err, fallback)); } finally { setBusy(false); }
  };

  const start = (fromCodePage: boolean) => act(async () => {
    const problem = detailsProblem(form.fullName, email);
    if (problem) { setError(problem); return; }
    const res = await post<SignupStartResult>('/auth/register/start', { fullName: form.fullName.trim(), email });
    setVerificationRequired(res.data.verificationRequired);
    if (res.data.expiresInMinutes) setExpiresInMinutes(res.data.expiresInMinutes);
    setCode('');
    if (res.data.verificationRequired) setCooldown(RESEND_SECONDS);
    if (!fromCodePage) setStep(stepAfterDetails(res.data));
  }, 'Could not send the code');

  const verify = () => act(async () => {
    await post('/auth/register/verify', { email, code });
    setStep('password');
  }, 'Could not check the code');

  const create = () => act(async () => {
    const problem = passwordProblem(form.password, form.confirmPassword, minLength);
    if (problem) { setError(problem); return; }
    try {
      await register({ fullName: form.fullName.trim(), email, password: form.password, confirmPassword: form.confirmPassword, code: verificationRequired ? code : undefined });
    } catch (err) {
      if (err instanceof ApiRequestError) {
        // The code ran out or was used up since it was checked: back to the code page to ask for a new one.
        if (err.code === 'INVALID_SIGNUP_CODE') { setStep('code'); setCode(''); }
        // The server started asking for a code after the first page was sent (no code was emailed): start again from there.
        if (err.code === 'EMAIL_CODE_REQUIRED') { setVerificationRequired(true); setStep('details'); }
      }
      throw err;
    }
  }, 'Could not create your account');

  const goBack = () => {
    const before = stepBefore(step, verificationRequired);
    if (!before) return;
    setError('');
    setStep(before);
  };

  const titles: Record<SignupStep, [string, string]> = {
    details: ['Create your account', 'Sign up to start your deliveries'],
    code: ['Check your email', `We sent a ${CODE_LENGTH}-digit code to ${email}. It expires in ${expiresInMinutes} minutes.`],
    password: ['Choose a password', `Almost done. This is the password you will use to sign in with ${email}.`],
  };
  const order: SignupStep[] = verificationRequired ? ['details', 'code', 'password'] : ['details', 'password'];

  return (
    <Screen style={{ backgroundColor: c.background }}>
        <StatusBar style="dark" />
        <KeyboardAwareScrollView contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 24, paddingTop: 64, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
          <LightBrand name={config?.platformName || 'Routify'} />
          {step !== 'details' ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={goBack} hitSlop={10} style={s.back}>
              <Text style={s.backText}>‹  Back</Text>
            </Pressable>
          ) : null}
          <Text style={s.title}>{titles[step][0]}</Text>
          <Text style={s.subtitle}>{titles[step][1]}</Text>
          <View style={s.steps} accessibilityLabel={`Step ${order.indexOf(step) + 1} of ${order.length}`}>
            {order.map((name, i) => <View key={name} style={[s.stepBar, i <= order.indexOf(step) && { backgroundColor: c.ink }]} />)}
          </View>

          <LightError text={error} />

          {step === 'details' ? (
            <>
              <View style={{ gap: 20 }}>
                <LightField label="Full name" value={form.fullName} onChangeText={set('fullName')} placeholder="e.g. Seán Murphy" autoCapitalize="words" autoComplete="name" />
                <LightField label="Email" autoCapitalize="none" keyboardType="email-address" autoComplete="email" value={form.email} onChangeText={set('email')} placeholder="you@example.ie"
                  returnKeyType="go" onSubmitEditing={() => { if (form.fullName && form.email) void start(false); }} />
              </View>
              <LightButton title="Send code" onPress={() => start(false)} loading={busy} disabled={!form.fullName.trim() || !email} style={{ marginTop: 28 }} />
              <LightDivider />
              {/* MISSING: see missing.md — there is no Google sign-in in the app or API yet. */}
              <GoogleButton />
            </>
          ) : null}

          {step === 'code' ? (
            <>
              <LightField label={`${CODE_LENGTH}-digit code`} keyboardType="number-pad" {...AUTOFILL.oneTimeCode} value={code} onChangeText={(v) => setCode(onlyCodeDigits(v))} placeholder="123456"
                returnKeyType="go" onSubmitEditing={() => { if (code.length === CODE_LENGTH) void verify(); }} />
              <LightButton title="Verify code" onPress={verify} loading={busy} disabled={code.length !== CODE_LENGTH} style={{ marginTop: 28 }} />
              <Pressable accessibilityRole="button" onPress={() => start(true)} disabled={busy || cooldown > 0} style={{ alignItems: 'center', paddingVertical: 16 }}>
                <Text style={{ color: c.textSecondary, fontSize: 14 }}>
                  Didn&apos;t get it? <Text style={{ color: cooldown ? c.placeholder : c.link, fontWeight: '600' }}>{cooldown ? `Resend in ${cooldown}s` : 'Send a new code'}</Text>
                </Text>
              </Pressable>
              <Text style={s.hint}>Check your spam folder if it does not arrive within a minute.</Text>
              {__DEV__ ? <Text style={s.hint}>Development: with EMAIL_PROVIDER=console and SIGNUP_EMAIL_VERIFICATION=on the code is printed in the API server&apos;s terminal.</Text> : null}
            </>
          ) : null}

          {step === 'password' ? (
            <>
              <View style={{ gap: 20 }}>
                <LightField label="Password" secureTextEntry {...AUTOFILL.newPassword} value={form.password} onChangeText={set('password')} placeholder={`At least ${minLength} characters`} />
                <LightField label="Confirm password" secureTextEntry {...AUTOFILL.newPassword} value={form.confirmPassword} onChangeText={set('confirmPassword')} placeholder="Type it again"
                  returnKeyType="go" onSubmitEditing={() => { if (form.password && form.confirmPassword) void create(); }} />
              </View>
              <LightButton title="Create account" onPress={create} loading={busy} disabled={!form.password || !form.confirmPassword} style={{ marginTop: 28 }} />
            </>
          ) : null}

          <Pressable accessibilityRole="button" onPress={onGoLogin} style={{ alignItems: 'center', marginTop: 'auto', paddingTop: 40, paddingBottom: 8 }}>
            <Text style={{ color: c.textSecondary, fontSize: 15 }}>Already have an account?  <Text style={{ color: c.link, fontWeight: '600' }}>Sign in</Text></Text>
          </Pressable>
        </KeyboardAwareScrollView>
    </Screen>
  );
}

const s = StyleSheet.create({
  back: { alignSelf: 'flex-start', marginTop: 28, backgroundColor: c.soft, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999 },
  backText: { color: c.text, fontWeight: '700', fontSize: 13 },
  title: { color: c.text, fontSize: 30, fontWeight: '800', letterSpacing: -0.6, marginTop: 28, marginBottom: 8 },
  subtitle: { color: c.textSecondary, fontSize: 16, lineHeight: 22, marginBottom: 20 },
  steps: { flexDirection: 'row', gap: 6, marginBottom: 24 },
  stepBar: { flex: 1, height: 4, borderRadius: 2, backgroundColor: c.track },
  hint: { color: c.placeholder, fontSize: 12, textAlign: 'center', lineHeight: 17, marginTop: 4 },
});
