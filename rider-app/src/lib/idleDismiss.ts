/**
 * Closes the keyboard once the rider stops typing (client requirement: 15 seconds without a keystroke).
 *
 * Pure timer logic with no React Native import, so it runs in the node test suite. `AppTextInput` wires it to a
 * TextInput: every keystroke calls `touch()` (restarts the countdown), blur and unmount call `cancel()`.
 * Focusing a box without typing does not start the countdown, so a rider who taps a box and reads is not interrupted.
 */
export const IDLE_DISMISS_MS = 15000;

type Timers = {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export type IdleDismiss = { touch: () => void; cancel: () => void };

export function createIdleDismiss(ms: number, dismiss: () => void, timers: Timers = realTimers): IdleDismiss {
  let handle: unknown = null;
  const cancel = () => {
    if (handle != null) timers.clear(handle);
    handle = null;
  };
  return {
    touch() {
      cancel();
      if (!(ms > 0)) return;
      handle = timers.set(() => { handle = null; dismiss(); }, ms);
    },
    cancel,
  };
}
