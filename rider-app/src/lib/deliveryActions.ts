import { Alert } from 'react-native';
import { ApiRequestError } from './api';
import { submitStopEvent } from './outbox';
import type { Delivery } from './types';
import { stopLabel } from './format';

const confirm = (title: string, message: string, action: string) => new Promise<boolean>((resolve) => {
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
    { text: action, onPress: () => resolve(true) },
  ], { cancelable: true, onDismiss: () => resolve(false) });
});

/**
 * Marks a delivery delivered from a list: asks first, then one request (the server records "arrived" itself), and asks
 * again if earlier stops on the route are still open. Resolves true when it was marked delivered.
 */
export async function markDelivered(delivery: Delivery): Promise<boolean> {
  const name = stopLabel(delivery);
  if (!(await confirm('Mark as delivered?', `Confirm the parcel was handed over to ${name}. A proof photo can be added from the delivery details.`, 'Delivered'))) return false;
  try {
    await submitStopEvent(delivery.id, { type: 'deliver' }, `Delivered · ${name}`);
  } catch (err) {
    if (!(err instanceof ApiRequestError) || err.code !== 'EARLIER_STOPS_REMAIN') throw err;
    if (!(await confirm('Earlier stops still open', 'Some stops before this one on your route are not finished yet. Deliver this one anyway?', 'Continue anyway'))) return false;
    await submitStopEvent(delivery.id, { type: 'deliver', allowSkip: true }, `Delivered · ${name}`);
  }
  return true;
}

