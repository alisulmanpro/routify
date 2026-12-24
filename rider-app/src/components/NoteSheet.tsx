import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { AppTextInput } from './AppTextInput';
import { LightButton, LightError } from './LightKit';
import { OptionSheet } from './OptionSheet';
import { errorText } from '../lib/api';
import { stopCardText } from '../lib/format';
import type { Delivery } from '../lib/types';
import { light as c, lightRadius as lr } from '../lib/theme';

/** As long as the server keeps for one stop. */
export const NOTE_MAX = 1000;

/** The note of one stop, opened with its pencil: write, change or clear it. Open while `stop` is set. */
export default function NoteSheet({ stop, onSave, onClose }: { stop: Delivery | null; onSave: (stop: Delivery, note: string) => Promise<void>; onClose: () => void }) {
  return (
    <OptionSheet visible={!!stop} title={stop?.note ? 'Edit note' : 'Add note'} subtitle={stop ? stopCardText(stop).title : undefined} onClose={onClose}>
      {stop ? <NoteForm key={stop.id} stop={stop} onSave={onSave} onClose={onClose} /> : null}
    </OptionSheet>
  );
}

function NoteForm({ stop, onSave, onClose }: { stop: Delivery; onSave: (stop: Delivery, note: string) => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState(stop.note ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await onSave(stop, text.trim());
      onClose();
    } catch (err) {
      setError(errorText(err, 'Could not save the note. Please try again.'));
      setSaving(false);
    }
  };
  return (
    <>
      <AppTextInput value={text} onChangeText={setText} placeholder="e.g. Leave with the neighbour at no. 12" placeholderTextColor={c.placeholder}
        accessibilityLabel="Note" autoFocus multiline maxLength={NOTE_MAX} textAlignVertical="top" style={s.input} />
      <LightError text={error} />
      <LightButton title="Save note" onPress={() => void save()} loading={saving} disabled={text.trim() === (stop.note ?? '')} />
    </>
  );
}

const s = StyleSheet.create({
  input: { minHeight: 110, maxHeight: 220, borderWidth: 1, borderColor: c.border, borderRadius: lr.field, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: c.text, marginTop: 10, marginBottom: 16 },
});
