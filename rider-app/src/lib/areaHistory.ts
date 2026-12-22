import type { ServiceArea } from './types';

export type LocationPoint = { latitude: number; longitude: number };

export const areaHistoryKey = (userId: string) => `dp_area_history_${userId}`;

export function samePoint(a: LocationPoint | null | undefined, b: LocationPoint | null | undefined): boolean {
  return !!a && !!b && Math.abs(a.latitude - b.latitude) < 0.00001 && Math.abs(a.longitude - b.longitude) < 0.00001;
}

export function areaKey(area: ServiceArea): string {
  return `${area.countryCode.toUpperCase()}:${area.city.trim().toLowerCase()}`;
}

/** Most recently confirmed areas first, one entry per city/country. */
export function rememberAreas(history: ServiceArea[], ...areas: (ServiceArea | null | undefined)[]): ServiceArea[] {
  const unique = new Map<string, ServiceArea>();
  for (const area of [...areas, ...history]) {
    if (area && !unique.has(areaKey(area))) unique.set(areaKey(area), area);
  }
  return [...unique.values()].slice(0, 20);
}

export function parseAreaHistory(raw: string | null): ServiceArea[] {
  try {
    const parsed: unknown = JSON.parse(raw || '[]');
    if (!Array.isArray(parsed)) return [];
    return rememberAreas(parsed.filter((a): a is ServiceArea => !!a && typeof a.city === 'string'
      && typeof a.countryCode === 'string' && Number.isFinite(a.latitude) && Number.isFinite(a.longitude)
      && Math.abs(a.latitude) <= 90 && Math.abs(a.longitude) <= 180));
  } catch {
    return [];
  }
}
