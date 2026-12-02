/**
 * Pure helpers for error reporting (kept free of React Native so they are unit-tested in Node): what a failed request
 * is called in Sentry, how often it is reported, and how addresses are cleaned of query strings.
 */

/** "/deliveries/4f3c...-uuid/events?x=1" becomes "/deliveries/:id/events": no ids or query strings reach Sentry. */
export function normalizePath(path: string): string {
  const [pathname] = path.split('?');
  return pathname
    .split('/')
    .map((part) => (/^[0-9]+$/.test(part) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(part) || /^[0-9a-z]{20,}$/i.test(part) ? ':id' : part))
    .join('/');
}

/** Lets one report per key through every `windowMs`, so a server outage is one Sentry issue, not thousands of events. */
export class ReportThrottle {
  private last = new Map<string, number>();
  constructor(private windowMs: number) {}
  allow(key: string, now: number): boolean {
    const previous = this.last.get(key);
    if (previous !== undefined && now - previous < this.windowMs) return false;
    this.last.set(key, now);
    return true;
  }
}

/** Removes the query string from an address (it can carry search text or dates). */
export function stripQuery(url: string): string {
  const i = url.indexOf('?');
  return i < 0 ? url : url.slice(0, i);
}

type Crumb = { category?: string; data?: Record<string, unknown> };

/** Sentry's automatic fetch/XHR breadcrumbs include the full URL; keep the path only. */
export function scrubBreadcrumb<T extends Crumb>(crumb: T): T {
  if ((crumb.category === 'fetch' || crumb.category === 'xhr') && typeof crumb.data?.url === 'string') {
    return { ...crumb, data: { ...crumb.data, url: stripQuery(crumb.data.url) } };
  }
  return crumb;
}
