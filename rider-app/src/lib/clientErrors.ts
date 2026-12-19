import Constants from 'expo-constants';
import { Platform } from 'react-native';
import * as Updates from 'expo-updates';
import { API_URL, getTokens } from './api';
import { buildClientErrorReport, type ClientErrorInput } from './clientErrorReport';
import { ReportThrottle } from './monitoringCore';

/**
 * Sends crash / bug reports to the Routify API so they show up in the admin console (Sentry stays useful too).
 *
 * Never includes a request body, a token, an email, a phone number or an address: the payload is built from the error
 * text only, scrubbed here and scrubbed again by the API. Sending is fire-and-forget and can never throw into the
 * app's error path, and repeats of the same message are throttled to one per five minutes.
 */
const throttle = new ReportThrottle(5 * 60_000);
const TIMEOUT_MS = 8_000;

function context(input: ClientErrorInput): ClientErrorInput {
  return {
    ...input,
    appVersion: Constants.expoConfig?.version ?? undefined,
    platform: Platform.OS,
    osVersion: Platform.Version != null ? String(Platform.Version) : undefined,
    updateId: Updates.updateId ?? undefined,
  };
}

/** Sends one report. Resolves true when the API accepted it; never rejects. */
export async function reportClientError(input: ClientErrorInput, opts: { force?: boolean } = {}): Promise<boolean> {
  // Automatic reports only leave release builds: development errors are already on the screen.
  if (!opts.force && __DEV__) return false;
  try {
    const report = buildClientErrorReport(context(input));
    const key = `${report.kind}:${report.screen ?? ''}:${report.message}`;
    if (!opts.force && !throttle.allow(key, Date.now())) return false;

    const tokens = await getTokens().catch(() => null);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(`${API_URL}/api/v1/client-errors`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(tokens?.accessToken ? { Authorization: `Bearer ${tokens.accessToken}` } : {}) },
        body: JSON.stringify(report),
        signal: controller.signal,
      });
      return res.ok;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

type GlobalErrorHandler = (error: unknown, isFatal?: boolean) => void;
type ErrorUtilsLike = {
  getGlobalHandler?: () => GlobalErrorHandler | undefined;
  setGlobalHandler?: (handler: GlobalErrorHandler) => void;
};

let installed = false;

/**
 * Catches JS errors that no React boundary sees (event handlers, async callbacks, native bridge crashes) and reports
 * them once, then lets React Native's own handler run so the red box / crash behaviour does not change.
 */
export function installClientErrorReporting() {
  if (installed) return;
  installed = true;
  const errorUtils = (globalThis as typeof globalThis & { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
  if (!errorUtils?.setGlobalHandler) return;
  const previous = errorUtils.getGlobalHandler?.();
  errorUtils.setGlobalHandler((error, isFatal) => {
    const err = error instanceof Error ? error : new Error(String(error));
    void reportClientError({
      kind: isFatal ? 'render_crash' : 'unhandled_error',
      message: err.message || 'Unknown client error',
      stack: err.stack,
      screen: 'app',
    });
    previous?.(error, isFatal);
  });
}
