/**
 * Pure helpers for crash / bug reports sent to the Routify API (kept free of React Native so they run in Node tests).
 *
 * A report never carries a request body, a password, an email, a phone number or an address. The API scrubs every
 * field again and caps its length; this is the client-side half of that promise.
 */

export type ClientErrorKind = 'render_crash' | 'unhandled_error' | 'api_error' | 'manual';

export type ClientErrorInput = {
  kind: ClientErrorKind;
  message: string;
  stack?: string | null;
  screen?: string | null;
  appVersion?: string | null;
  platform?: string | null;
  osVersion?: string | null;
  updateId?: string | null;
};

export type ClientErrorReport = {
  source: 'rider_app';
  kind: ClientErrorKind;
  message: string;
  stack?: string;
  screen?: string;
  appVersion?: string;
  platform?: string;
  osVersion?: string;
  updateId?: string;
};

const MAX_MESSAGE = 500;
const MAX_STACK = 2000;
const MAX_SCREEN = 200;
const MAX_VERSION = 40;
const MAX_PLATFORM = 40;
const MAX_OS = 80;
const MAX_UPDATE_ID = 64;

const SECRET_FIELD = /(["']?\b(?:password|passcode|token|access[_-]?token|refresh[_-]?token|authorization|api[_-]?key|secret|address)\b["']?\s*[:=]\s*)([^\n,;}]{1,200})/gi;
const BEARER = /\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const URL = /(https?:\/\/[^\s?#]+)(?:\?[^\s#]*)?(?:#[^\s]*)?/gi;
const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
// Spaces and tabs only, never a newline: one number on a line must not swallow the start of the next line.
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

/** Removes personal data and secrets, collapses blank lines and caps the field at `limit` characters. */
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

/** The exact JSON body the app sends. Fields that have no value are left out, never sent as null. */
export function buildClientErrorReport(input: ClientErrorInput): ClientErrorReport {
  const report: ClientErrorReport = {
    source: 'rider_app',
    kind: input.kind,
    message: scrubClientText(input.message, MAX_MESSAGE) || 'Unknown client error',
  };
  const optional: [keyof Pick<ClientErrorReport, 'stack' | 'screen' | 'appVersion' | 'platform' | 'osVersion' | 'updateId'>, string | null | undefined, number][] = [
    ['stack', input.stack, MAX_STACK],
    ['screen', input.screen, MAX_SCREEN],
    ['appVersion', input.appVersion, MAX_VERSION],
    ['platform', input.platform, MAX_PLATFORM],
    ['osVersion', input.osVersion, MAX_OS],
    ['updateId', input.updateId, MAX_UPDATE_ID],
  ];
  for (const [key, value, limit] of optional) {
    const clean = scrubClientText(value, limit);
    if (clean) report[key] = clean;
  }
  return report;
}
