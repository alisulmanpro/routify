import { useState } from 'react';
import { Modal } from 'react-native';
import AddressScan from './AddressScan';
import ScanModeSwitch from './ScanModeSwitch';

type Props = {
  visible: boolean;
  /** The Eircodes the rider picked, in the order they are on the sheet. */
  onEircodes: (codes: string[]) => void;
  /** Address mode: the addresses the rider picked (Eircodes left out), in the order they are on the sheet. */
  onAddresses: (addresses: string[]) => void;
  onTypeInstead: () => void;
  onClose: () => void;
};

type Mode = 'eircodes' | 'addresses';
const MODES = [{ key: 'eircodes', label: 'Eircodes' }, { key: 'addresses', label: 'Addresses' }] as const;
// The mode last used, so a rider scanning sheet after sheet of one kind is not switching every time.
let lastMode: Mode = 'eircodes';

/**
 * Sheet scan: one photo of a page with many Eircodes or many addresses (a list, a printout, a screen). Eircodes mode
 * boxes every Eircode; Addresses mode boxes every address line and ignores the Eircodes in them. The rider taps the ones
 * to add, or Select all. What was picked then goes through the same checks as an imported file.
 */
export default function EircodeSheetScan({ visible, ...props }: Props) {
  return (
    <Modal visible={visible} animationType="fade" onRequestClose={props.onClose}>
      {visible ? <SheetBody {...props} /> : null}
    </Modal>
  );
}

function SheetBody({ onEircodes, onAddresses, onTypeInstead, onClose }: Omit<Props, 'visible'>) {
  const [mode, setModeState] = useState<Mode>(lastMode);
  const setMode = (next: Mode) => { lastMode = next; setModeState(next); };
  const modeSwitch = <ScanModeSwitch items={MODES} value={mode} onChange={setMode} />;
  // A new key starts a fresh camera for the other mode, like the live scanner's Eircode / Address switch.
  return mode === 'addresses'
    ? <AddressScan key="addresses" kind="addresses" onAddresses={onAddresses} onTypeInstead={onTypeInstead} onClose={onClose} modeSwitch={modeSwitch} />
    : <AddressScan key="eircodes" kind="eircodes" onEircodes={onEircodes} onTypeInstead={onTypeInstead} onClose={onClose} modeSwitch={modeSwitch} />;
}
