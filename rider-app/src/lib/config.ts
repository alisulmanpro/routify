/**
 * The API address the app talks to, checked once at start-up.
 *
 * Development may use the LAN address in .env (http is fine there). A release build must have an https address:
 * a build made without EXPO_PUBLIC_API_URL used to fall back to http://localhost:4000 and every request failed, and a
 * typo to http:// would have sent logins in clear text. Now such a build shows a "not set up correctly" screen instead.
 */
export type ApiUrlProblem = 'missing' | 'invalid' | 'insecure';

export type ResolvedApiUrl = { url: string; problem: ApiUrlProblem | null };

const DEV_FALLBACK = 'http://localhost:4000';

export function resolveApiUrl(raw: string | undefined, isDev: boolean): ResolvedApiUrl {
  const value = (raw ?? '').trim().replace(/\/+$/, '');
  if (!value) return isDev ? { url: DEV_FALLBACK, problem: null } : { url: '', problem: 'missing' };

  let protocol: string;
  try {
    protocol = new URL(value).protocol;
  } catch {
    return { url: isDev ? value : '', problem: 'invalid' };
  }
  if (isDev) return { url: value, problem: null };
  if (protocol !== 'https:') return { url: '', problem: protocol === 'http:' ? 'insecure' : 'invalid' };
  return { url: value, problem: null };
}

/** A short code a rider can read out to support; it says what is wrong without showing addresses. */
export const API_URL_PROBLEM_CODE: Record<ApiUrlProblem, string> = {
  missing: 'API_URL_MISSING',
  invalid: 'API_URL_INVALID',
  insecure: 'API_URL_NOT_HTTPS',
};
