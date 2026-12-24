import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from '../components/KeyboardAware';
import { StatusBar } from 'expo-status-bar';
import { useAuth } from '../lib/auth';
import { errorText, get, post } from '../lib/api';
import type { PublicConfig } from '../lib/types';
import { Screen } from '../components/Kit';
import { LightBrand, LightButton, LightError, LightField } from '../components/LightKit';
import { AUTOFILL } from '../lib/inputs';
import { CODE_LENGTH, isDeadResetCode, isEmail, isUnknownEmail, onlyCodeDigits, passwordProblem, RESEND_SECONDS } from '../lib/signupFlow';
import { light as c } from '../lib/theme';

type Step = 'email' | 'code' | 'password' | 'done';

/** Email → 6-digit code → new password, then the rider is signed straight in. */
export default function ForgotPassword({ initialEmail = '', onBack, onRegister }: { initialEmail?: string; onBack: () => void; onRegister: () => void }) {
  const { login } = useAuth();
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [minLength, setMinLength] = useState(8);
  // The address the server said has no account: Sign up is offered while it is still in the box.
  const [unknownEmail, setUnknownEmail] = useState('');

  useEffect(() => { get<PublicConfig>('/config').then((res) => setMinLength(res.data.minPasswordLength || 8)).catch(() => {}); }, []);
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

  const sendCode = () => act(async () => {
    if (!isEmail(email)) { setError('Enter a valid email address.'); return; }
    try {
      await post('/auth/forgot-password', { email: email.trim() });
    } catch (err) {
      if (isUnknownEmail(err)) { setUnknownEmail(email.trim()); setStep('email'); }
      throw err;
    }
    setCode('');
    setCooldown(RESEND_SECONDS);
    setStep('code');
  }, 'Could not send the code. Please try again.');

  // The app was closed while the rider was reading the email: the code they already have still works.
  const haveCode = () => {
    if (!isEmail(email)) { setError('Enter the email address the code was sent to.'); return; }
    setError('');
    setCode('');
    setStep('code');
  };

  const verifyCode = () => act(async () => {
    await post('/auth/reset-password/verify', { email: email.trim(), code });
    setStep('password');
  }, 'Could not check the code. Please try again.');

  const resetPassword = () => act(async () => {
    const problem = passwordProblem(password, confirm, minLength);
    if (problem) { setError(problem); return; }
    try {
      await post('/auth/reset-password', { email: email.trim(), code, newPassword: password, confirmPassword: confirm });
    } catch (err) {
      // The code ran out since it was checked: back to the code page, where a new one can be asked for.
      if (isDeadResetCode(err)) { setCode(''); setStep('code'); }
      throw err;
    }
    // The password is changed from here on and the code is used up, so a failed sign-in must not look like a failed reset.
    try { await login(email.trim(), password); } catch { setStep('done'); }
  }, 'Could not reset your password. Please try again.');

  const titles: Record<Step, [string, string]> = {
    email: ['Forgot your password?', "Enter your account's email and we'll send you a 6-digit code."],
    code: ['Check your email', `Enter the ${CODE_LENGTH}-digit code sent to ${email.trim()}. It expires in 15 minutes.`],
    password: ['Choose a new password', 'This signs you out on every other device.'],
    done: ['Password changed', 'Your new password is saved. Sign in with it to continue.'],
  };

  const order: Step[] = ['email', 'code', 'password'];
  const goBack = () => { setError(''); if (step === 'email' || step === 'done') onBack(); else setStep(step === 'password' ? 'code' : 'email'); };

  return (
    <Screen style={{ backgroundColor: c.background }}>
        <StatusBar style={c.statusBar} />
        <KeyboardAwareScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
          <LightBrand />
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={goBack} hitSlop={10} style={s.back}>
            <Text style={s.backText}>‹  Back</Text>
          </Pressable>
          <Text style={s.title}>{titles[step][0]}</Text>
          <Text style={s.subtitle}>{titles[step][1]}</Text>
          {step !== 'done' ? (
            <View style={s.steps} accessibilityLabel={`Step ${order.indexOf(step) + 1} of ${order.length}`}>
              {order.map((name, i) => <View key={name} style={[s.stepBar, i <= order.indexOf(step) && { backgroundColor: c.ink }]} />)}
            </View>
          ) : null}

          <LightError text={error} />

          {step === 'email' ? (
            <>
              <LightField label="Email" {...AUTOFILL.email} autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail}
                placeholder="name@example.com" returnKeyType="send" onSubmitEditing={() => { if (email.trim()) void sendCode(); }} />
              <LightButton title="Send code" onPress={sendCode} loading={busy} disabled={!email.trim()} style={{ marginTop: 28 }} />
              {unknownEmail && unknownEmail === email.trim() ? <LightButton title="Sign up" variant="outline" onPress={onRegister} style={{ marginTop: 12 }} /> : null}
              <Pressable accessibilityRole="button" onPress={haveCode} disabled={busy} style={{ alignItems: 'center', paddingVertical: 16 }}>
                <Text style={{ color: c.link, fontSize: 14, fontWeight: '600' }}>I already have a code</Text>
              </Pressable>
            </>
          ) : null}

          {step === 'code' ? (
            <>
              <LightField label="6-digit code" keyboardType="number-pad" {...AUTOFILL.oneTimeCode}
                value={code} onChangeText={(v) => setCode(onlyCodeDigits(v))} placeholder="Enter the 6-digit code"
                returnKeyType="go" onSubmitEditing={() => { if (code.length === CODE_LENGTH) void verifyCode(); }} />
              <LightButton title="Verify code" onPress={verifyCode} loading={busy} disabled={code.length !== CODE_LENGTH} style={{ marginTop: 28 }} />
              <Pressable accessibilityRole="button" onPress={sendCode} disabled={busy || cooldown > 0} style={{ alignItems: 'center', paddingVertical: 16 }}>
                <Text style={{ color: c.textSecondary, fontSize: 14 }}>
                  Didn&apos;t get it? <Text style={{ color: cooldown ? c.placeholder : c.link, fontWeight: '600' }}>{cooldown ? `Resend in ${cooldown}s` : 'Send a new code'}</Text>
                </Text>
              </Pressable>
              <Text style={s.hint}>Nothing after a minute? Check your spam folder, and that this is the email you signed up with.</Text>
            </>
          ) : null}

          {step === 'password' ? (
            <View style={{ gap: 20 }}>
              <LightField label={`New password (min ${minLength} characters)`} {...AUTOFILL.newPassword} secureTextEntry value={password} onChangeText={setPassword} placeholder="Enter a new password" />
              <LightField label="Confirm new password" {...AUTOFILL.newPassword} secureTextEntry value={confirm} onChangeText={setConfirm} placeholder="Enter it again"
                returnKeyType="go" onSubmitEditing={() => { if (password && confirm) void resetPassword(); }} />
              <LightButton title="Reset password & sign in" onPress={resetPassword} loading={busy} disabled={!password || !confirm} style={{ marginTop: 8 }} />
            </View>
          ) : null}

          {step === 'done' ? <LightButton title="Go to sign in" onPress={onBack} style={{ marginTop: 8 }} /> : null}
        </KeyboardAwareScrollView>
    </Screen>
  );
}

const s = StyleSheet.create({
  page: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 64, paddingBottom: 16 },
  back: { alignSelf: 'flex-start', marginTop: 28, backgroundColor: c.soft, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999 },
  backText: { color: c.text, fontWeight: '700', fontSize: 13 },
  title: { color: c.text, fontSize: 30, fontWeight: '800', letterSpacing: -0.6, marginTop: 28, marginBottom: 8 },
  subtitle: { color: c.textSecondary, fontSize: 16, lineHeight: 22, marginBottom: 20 },
  steps: { flexDirection: 'row', gap: 6, marginBottom: 24 },
  stepBar: { flex: 1, height: 4, borderRadius: 2, backgroundColor: c.track },
  hint: { color: c.placeholder, fontSize: 12, textAlign: 'center', lineHeight: 17, marginTop: 4 },
});
