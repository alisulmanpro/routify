import * as Sentry from '@sentry/react-native';
import * as Updates from 'expo-updates';
import type { ComponentType } from 'react';
import { normalizePath, ReportThrottle, scrubBreadcrumb } from './monitoringCore';

/**
 * Crash and error reporting (P0.8). On only in release builds with EXPO_PUBLIC_SENTRY_DSN set; no personal data
 * (no IPs, request bodies or screenshots). Without the DSN this does nothing, so builds without Sentry keep working.
 *
 * What an event carries: the app release (set by Sentry), the update channel (production/preview) as `environment`,
 * the OTA update id, the signed-in rider's id only (no name or email), and the last requests as breadcrumbs with paths
 * but no ids or query strings.
 */
const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;
const enabled = !!dsn && !__DEV__;

if (enabled) {
  Sentry.init({
    dsn,
    sendDefaultPii: false,
    tracesSampleRate: 0.05,
    attachScreenshot: false,
    environment: Updates.channel || 'unknown',
    beforeBreadcrumb: scrubBreadcrumb,
  });
  Sentry.setTag('update_id', Updates.updateId ?? 'embedded');
}

export function withSentry<P extends Record<string, unknown>>(App: ComponentType<P>): ComponentType<P> {
  return enabled ? (Sentry.wrap(App as ComponentType<Record<string, unknown>>) as ComponentType<P>) : App;
}

/** Tells Sentry which rider the events belong to: the id only. Pass null on sign-out. */
export function setMonitoringUser(id: string | null) {
  if (enabled) Sentry.setUser(id ? { id } : null);
}

// One report per route per 10 minutes for server errors; every request still leaves a breadcrumb.
const serverErrors = new ReportThrottle(10 * 60_000);

/** Records one finished request. Never throws, so monitoring can not break a request. */
export function recordRequest(info: { method: string; path: string; status?: number; ms: number; failure?: 'timeout' | 'offline' }) {
  if (!enabled) return;
  try {
    const route = `${info.method} ${normalizePath(info.path)}`;
    const failed = info.status !== undefined && info.status >= 500;
    Sentry.addBreadcrumb({
      category: 'api', type: 'http', level: failed || info.failure ? 'error' : info.status !== undefined && info.status >= 400 ? 'warning' : 'info',
      message: route, data: { status: info.status, ms: info.ms, failure: info.failure },
    });
    // 5xx means the server (or Vercel) failed: worth an event. 4xx are the rider's or app's mistakes, shown on screen;
    // offline and timeouts are normal on a phone and stay breadcrumbs.
    if (failed && serverErrors.allow(route, Date.now())) {
      Sentry.captureMessage(`API ${info.status} ${route}`, { level: 'error', tags: { api_route: route, api_status: String(info.status) } });
    }
  } catch { /* monitoring must never break the app */ }
}
