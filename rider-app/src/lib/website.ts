import { Alert, Linking } from 'react-native';

/** The public website (privacy and support pages). Set EXPO_PUBLIC_WEBSITE_URL to move it, e.g. to a custom domain. */
export const WEBSITE_URL = (process.env.EXPO_PUBLIC_WEBSITE_URL || 'https://routify-rho.vercel.app').replace(/\/+$/, '');
export const SUPPORT_URL = `${WEBSITE_URL}/support/`;
export const PRIVACY_URL = `${WEBSITE_URL}/privacy/`;

export async function openWebsite(url: string) {
  try { await Linking.openURL(url); }
  catch { Alert.alert('Could not open the page', `Open ${url} in your browser.`); }
}
