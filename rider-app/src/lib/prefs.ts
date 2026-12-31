import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { Vibration } from 'react-native';

/** Small on-phone settings from Account > Settings: distance units and scan vibration. Kept in memory and on the phone. */
export type Units = 'km' | 'mi';
export type StopIdFormat = 'modern' | 'legacy';
export type Vehicle = 'car' | 'van' | 'bicycle' | 'lorry' | 'scooter';
export const VEHICLE_LABEL: Record<Vehicle, string> = { car: 'Car', van: 'Van', bicycle: 'Bicycle', lorry: 'Lorry', scooter: 'Scooter' };
export type Prefs = {
  units: Units; scanFeedback: boolean;
  /** Ask why a delivery failed; off, one tap marks the stop failed. */
  askFailReason: boolean;
  /** Screenshot import also copies the notes found beside each address. */
  copyComments: boolean;
  stopIds: StopIdFormat; vehicle: Vehicle;
};

const KEY = 'routify.prefs';
let prefs: Prefs = { units: 'km', scanFeedback: true, askFailReason: true, copyComments: true, stopIds: 'modern', vehicle: 'car' };
const listeners = new Set<() => void>();

void AsyncStorage.getItem(KEY).then((raw) => {
  if (!raw) return;
  try {
    const saved = JSON.parse(raw) as Partial<Prefs>;
    prefs = {
      units: saved.units === 'mi' ? 'mi' : 'km', scanFeedback: saved.scanFeedback !== false,
      askFailReason: saved.askFailReason !== false, copyComments: saved.copyComments !== false,
      stopIds: saved.stopIds === 'legacy' ? 'legacy' : 'modern',
      vehicle: saved.vehicle && saved.vehicle in VEHICLE_LABEL ? saved.vehicle : 'car',
    };
    listeners.forEach((l) => l());
  } catch { /* defaults stay */ }
});

export function setPrefs(patch: Partial<Prefs>) {
  prefs = { ...prefs, ...patch };
  void AsyncStorage.setItem(KEY, JSON.stringify(prefs));
  listeners.forEach((l) => l());
}

export const getPrefs = (): Prefs => prefs;

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const usePrefs = (): Prefs => useSyncExternalStore(subscribe, () => prefs);

const KM_PER_MILE = 1.609344;
const FEET_PER_METRE = 3.28084;

/** "12 km" or "7.5 mi". Under a kilometre (or mile) of distance the short unit is used: "350 m" or "800 ft". */
export function formatKm(km: number, units: Units, opts: { whole?: boolean } = {}): string {
  if (units === 'mi') {
    const miles = km / KM_PER_MILE;
    if (miles < 0.19) return `${Math.max(10, Math.round((km * 1000 * FEET_PER_METRE) / 50) * 50)} ft`;
    return `${opts.whole || miles >= 10 ? Math.round(miles) : miles.toFixed(1)} mi`;
  }
  if (km < 1) return `${Math.round(km * 1000)} m`;
  return `${opts.whole || km >= 10 ? Math.round(km) : km.toFixed(1)} km`;
}

/** Distance in metres as shown on the live turn banner ("350 m", "1.2 km", "800 ft", "0.4 mi"). */
export function formatMeters(m: number, units: Units): string {
  if (units === 'mi') {
    const feet = m * FEET_PER_METRE;
    return feet < 1000 ? `${Math.max(50, Math.round(feet / 50) * 50)} ft` : `${(m / 1000 / KM_PER_MILE).toFixed(1)} mi`;
  }
  return m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`;
}

/** The number and unit for a Stat tile: ["12", "km"]. */
export function kmParts(km: number, units: Units): [string, string] {
  return units === 'mi' ? [String(Math.round(km / KM_PER_MILE)), 'mi'] : [String(Math.round(km)), 'km'];
}

/** A short buzz when a scan or an add succeeds, unless the rider turned it off in Account. */
export function buzz(ms = 30) {
  if (prefs.scanFeedback) Vibration.vibrate(ms);
}
