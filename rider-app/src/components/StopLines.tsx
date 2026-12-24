import { Text, View } from 'react-native';
import { stopCardText } from '../lib/format';
import type { Delivery } from '../lib/types';
import { light as c } from '../lib/theme';

/**
 * The text of a stop in the Add stops list: the Eircode when it has one (bold), the address, and the rider's note in small
 * grey text, cut to one line however long it is. Without an Eircode the address is the bold title.
 */
export default function StopLines({ stop }: { stop: Delivery }) {
  const { title, address } = stopCardText(stop);
  return (
    <View>
      <Text style={{ color: c.text, fontWeight: '700', fontSize: 17 }} numberOfLines={address ? 1 : 2}>{title}</Text>
      {address ? <Text style={{ color: c.textSecondary, fontSize: 15, lineHeight: 21, marginTop: 4 }} numberOfLines={2}>{address}</Text> : null}
      <StopNote note={stop.note} />
    </View>
  );
}

/** A stop's note as one short grey line; nothing without a note. */
export function StopNote({ note }: { note: string | null }) {
  // Line breaks would end the one line early and hide the rest without "…".
  const text = note?.replace(/\s+/g, ' ').trim();
  return text ? <Text style={{ color: c.placeholder, fontSize: 13, marginTop: 4 }} numberOfLines={1} ellipsizeMode="tail">{text}</Text> : null;
}
