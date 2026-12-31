/** Small pure helpers over a route's stops: the number shown for a stop, and the one finished last. */
import type { StopIdFormat } from './prefs';
import type { Route, RouteStop } from './types';

/**
 * The Stop ID. Modern: A1, A2… in route order, fixed once the route is started (so it can be written on the parcel);
 * a stop added after that is B + its number. Legacy: the number the stop got as it was added, whatever the order.
 */
export function stopId(stop: RouteStop, format: StopIdFormat, stops: RouteStop[]): string {
  if (format === 'legacy') return String(stop.addedNo ?? stop.order);
  if (stop.loadNumber != null) return `A${stop.loadNumber}`;
  return stops.some((s) => s.loadNumber != null) ? `B${stop.addedNo ?? stop.order}` : `A${stop.order}`;
}

const finishedAt = (stop: RouteStop) => stop.delivery.deliveredAt ?? stop.delivery.failedAt;

/** The stop delivered or failed most recently today (what an "Undo" takes back); null when there is none. */
export function lastFinished(route: Route, now = new Date()): RouteStop | null {
  let last: RouteStop | null = null;
  for (const stop of route.stops) {
    if (stop.delivery.status !== 'delivered' && stop.delivery.status !== 'failed') continue;
    const at = finishedAt(stop);
    if (!at || new Date(at).toDateString() !== now.toDateString()) continue;
    if (!last || at > finishedAt(last)!) last = stop;
  }
  return last;
}
