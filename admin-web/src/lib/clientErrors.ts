import { API_URL, getAccessToken } from './api';

/**
 * Crash / bug reporting for the admin console. The report is visible on the Issues page.
 *
 * Only the error text and the route it happened on are sent: never a request body, a token, an email, a phone number
 * or an address. The text is scrubbed here and scrubbed again (and capped) by the API.
 */
export type ClientErrorKind = 'render_crash' | 'unhandled_error' | 'api_error' | 'manual';

export type ClientErrorInput = {
  kind: ClientErrorKind;
  message: string;
  stack?: string | null;
  screen?: string | null;
};

export type ClientErrorReport = {
  source: 'admin_web';
  kind: ClientErrorKind;
  message: string;
  stack?: string;
  screen?: string;
  appVersion?: string;
  platform?: string;
};

const MAX_MESSAGE = 500;
const MAX_STACK = 2000;
const MAX_SCREEN = 200;

const SECRET_FIELD = /(["']?\b(?:password|passcode|token|access[_-]?token|refresh[_-]?token|authorization|api[_-]?key|secret|address)\b["']?\s*[:=]\s*)([^\n,;}]{1,200})/gi;
const BEARER = /\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const URL = /(https?:\/\/[^\s?#]+)(?:\?[^\s#]*)?(?:#[^\s]*)?/gi;
const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE = /(?<![\w])\+?\d[\d \t().-]{5,}\d(?![\w])/g;
const EIRCODE = /\b[A-Z]\d{2}\s?[A-Z0-9]{4}\b/gi;
const STREET = /\b\d{1,5}\s+[^\n]{0,120}?\b(?:street|st\.?|road|rd\.?|avenue|ave\.?|lane|ln\.?|drive|dr\.?|court|ct\.?|way|place|pl\.?|terrace|ter\.?|close|crescent|cres\.?|boulevard|blvd\.?|highway|hwy\.?)\b\.?[^\n]{0,80}/gi;
const LONG_TOKEN = /\b(?:eyJ[\w-]*\.[\w-]+\.[\w-]+|[A-Fa-f0-9]{32,}|[A-Za-z0-9_-]{40,})\b/g;

/** Drops terminal control bytes without a control-character regex. */
function stripControl(value: string): string {
  return Array.from(value).filter((char) => {
    const code = char.charCodeAt(0);
    return !(code <= 8 || code === 11 || code === 12 || (code >= 14 && code <= 31) || code === 127);
  }).join('');
}

export function scrubClientText(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const phone = (match: string) => (match.replace(/\D/g, '').length >= 7 ? '[phone]' : match);
  const text = stripControl(value.replace(/\r\n?/g, '\n'))
    .replace(SECRET_FIELD, (_match, key: string) => `${key}[redacted]`)
    .replace(BEARER, 'Bearer [redacted]')
    .replace(URL, (_match, base: string) => base)
    .replace(EMAIL, '[email]')
    .replace(PHONE, phone)
    .replace(EIRCODE, '[postcode]')
    .replace(STREET, '[address]')
    .replace(LONG_TOKEN, '[token]')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
  const truncated = text.slice(0, limit).trim();
  return truncated || undefined;
}

export function buildClientErrorReport(input: ClientErrorInput): ClientErrorReport {
  const report: ClientErrorReport = {
    source: 'admin_web',
    kind: input.kind,
    message: scrubClientText(input.message, MAX_MESSAGE) || 'Unknown client error',
  };
  const stack = scrubClientText(input.stack, MAX_STACK);
  if (stack) report.stack = stack;
  // The route only: location.search can carry filters or an email search term.
  const screen = scrubClientText(input.screen ?? window.location.pathname, MAX_SCREEN);
  if (screen) report.screen = screen.split('?')[0];
  return report;
}

const recent = new Map<string, number>();
const WINDOW_MS = 5 * 60_000;
function allow(key: string, now: number) {
  const previous = recent.get(key);
  if (previous !== undefined && now - previous < WINDOW_MS) return false;
  recent.set(key, now);
  return true;
}

let sending = false;
let installed = false;

/** Sends one report; never rejects and never throws into the page's error path. */
export async function reportClientError(input: ClientErrorInput, opts: { force?: boolean } = {}): Promise<boolean> {
  if (!opts.force && import.meta.env.DEV) return false;
  if (sending) return false;
  try {
    const report = buildClientErrorReport(input);
    if (!opts.force && !allow(`${report.kind}:${report.screen}:${report.message}`, Date.now())) return false;
    sending = true;
    const token = getAccessToken();
    const res = await fetch(`${API_URL}/api/v1/client-errors`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(report),
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    sending = false;
  }
}

/** Catches render-independent JS errors and unhandled promise rejections once each. */
export function installClientErrorReporting() {
  if (installed) return;
  installed = true;
  window.addEventListener('error', (event) => {
    const error = event.error instanceof Error ? event.error : new Error(event.message || 'Unknown client error');
    void reportClientError({ kind: 'unhandled_error', message: error.message, stack: error.stack, screen: window.location.pathname });
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const error = reason instanceof Error ? reason : new Error(typeof reason === 'string' ? reason : 'Unhandled promise rejection');
    void reportClientError({ kind: 'unhandled_error', message: error.message, stack: error.stack, screen: window.location.pathname });
  });
}
