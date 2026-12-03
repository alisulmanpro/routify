import { useEffect, useState } from 'react';
import { ApiRequestError, API_URL, get } from '../lib/api';
import { useAuth } from '../lib/auth';
import { googleNativeAvailable, pickGoogleAccount } from '../lib/google';
import type { PublicConfig } from '../lib/types';
import { GoogleButton, LightDivider } from './LightKit';

// Whether the API has Google sign-in switched on. Asked once per app start; a failed ask is tried again at the next screen.
let serverAsk: Promise<boolean> | null = null;
function serverHasGoogle(): Promise<boolean> {
  serverAsk ??= get<PublicConfig>('/config')
    .then((res) => res.data.googleSignIn === true)
    .catch(() => { serverAsk = null; return false; });
  return serverAsk;
}

/**
 * The "or" line and the "Continue with Google" button under the sign-in and sign-up forms. Shows nothing unless Google
 * sign-in can really work here: Android (iOS needs Sign in with Apple first), a build that has the Google client id, and an
 * API that has it switched on. Problems are reported through `onError`.
 */
export function GoogleSignIn({ onError, disabled }: { onError: (text: string) => void; disabled?: boolean }) {
  const { loginWithGoogle } = useAuth();
  const [serverEnabled, setServerEnabled] = useState<boolean | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void serverHasGoogle().then((on) => { if (live) setServerEnabled(on); });
    return () => { live = false; };
  }, []);

  if (!googleNativeAvailable(serverEnabled)) return null;

  const press = async () => {
    setBusy(true);
    onError('');
    try {
      const picked = await pickGoogleAccount();
      if (!picked.ok) {
        if (picked.message) onError(picked.message);
        return;
      }
      await loginWithGoogle(picked.idToken);
    } catch (err) {
      onError(err instanceof ApiRequestError ? err.message : err instanceof TypeError ? `Could not connect to ${API_URL}. Check your internet connection.` : 'Could not sign in with Google');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <LightDivider />
      <GoogleButton onPress={press} loading={busy} disabled={disabled} />
    </>
  );
}
