import { forwardRef, useEffect, useRef } from 'react';
import { Keyboard, TextInput, type TextInputProps } from 'react-native';
import { createIdleDismiss, IDLE_DISMISS_MS, type IdleDismiss } from '../lib/idleDismiss';

export type AppTextInputProps = TextInputProps & {
  /**
   * Close the keyboard after this many ms without a keystroke. Defaults to 3000 (client requirement). Pass `false`
   * for a box where the keyboard must stay open.
   */
  idleDismissMs?: number | false;
};

/**
 * The app's TextInput. Use this instead of React Native's TextInput everywhere: it closes the keyboard once the rider
 * has typed something and then stopped for 3 seconds. The countdown restarts on every keystroke and stops on blur or
 * unmount, so it never closes the keyboard for a box that is no longer focused.
 */
export const AppTextInput = forwardRef<TextInput, AppTextInputProps>(function AppTextInput(
  { idleDismissMs = IDLE_DISMISS_MS, onChangeText, onBlur, ...props }, ref,
) {
  const idle = useRef<IdleDismiss | null>(null);
  const ms = idleDismissMs === false ? 0 : idleDismissMs;

  useEffect(() => {
    const controller = createIdleDismiss(ms, () => Keyboard.dismiss());
    idle.current = controller;
    return () => { controller.cancel(); idle.current = null; };
  }, [ms]);

  return (
    <TextInput ref={ref} {...props}
      onChangeText={(text) => { idle.current?.touch(); onChangeText?.(text); }}
      onBlur={(e) => { idle.current?.cancel(); onBlur?.(e); }} />
  );
});
