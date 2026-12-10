import { premium } from '../../lib/theme';

/**
 * The camera screens are black and white like the rest of the app: no orange accent, no navy, no green or yellow.
 * Same keys as `premium`, so a scanner file can import it in place of `premium as c`.
 */
export const scanPalette = {
  ...premium,
  background: '#000000', surface: '#0A0A0A', surfaceElevated: '#171717', surfaceSoft: '#202020',
  primary: '#FFFFFF', primaryDark: '#E5E5E5', success: '#FFFFFF', warning: '#FFFFFF', danger: '#FFFFFF',
  text: '#FFFFFF', textSecondary: '#D4D4D4', textMuted: '#A3A3A3', border: 'rgba(255,255,255,0.22)', divider: 'rgba(255,255,255,0.22)',
};

/** Translucent black panels over the camera picture. */
export const SCRIM = 'rgba(0,0,0,0.55)';
export const SCRIM_DARK = 'rgba(0,0,0,0.72)';
export const SCRIM_PANEL = 'rgba(0,0,0,0.88)';
