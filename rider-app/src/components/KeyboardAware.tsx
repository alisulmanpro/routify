import { createContext, forwardRef, useCallback, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from 'react';
import { Keyboard, Platform, ScrollView, StyleSheet, TextInput, View, type KeyboardEvent, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewProps } from 'react-native';
import { AppTextInput, type AppTextInputProps } from './AppTextInput';
import { iosNoAutofill } from '../lib/inputs';

/**
 * A ScrollView that keeps the focused input above the on-screen keyboard.
 *
 * Android apps are edge-to-edge now, so the window no longer shrinks when the keyboard opens and a plain
 * KeyboardAvoidingView leaves inputs underneath it. This adds the keyboard's height as extra scroll room and scrolls the
 * focused field into view, on open and whenever focus moves to another field. It only uses React Native's own Keyboard
 * API, so it works in Expo Go (react-native-keyboard-controller would need a development build).
 *
 * `footer` is pinned under the scrolling content and rides on top of the keyboard (e.g. "Already have an account? Sign in"),
 * so it is always visible however tall the form is. Without a footer the content just gets extra scroll room.
 */

const GAP = 24; // space kept between the focused field and the top of the keyboard
const SHOW = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
const HIDE = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

const KeyboardAwareContext = createContext<() => void>(() => {});

/** Inputs call this from onFocus, so moving between fields while the keyboard is open keeps the new one visible. */
export const useRevealOnFocus = () => useContext(KeyboardAwareContext);

/** A plain TextInput that keeps itself above the keyboard when it gains focus inside a KeyboardAwareScrollView. */
export const RevealingTextInput = forwardRef<TextInput, AppTextInputProps>(function RevealingTextInput(props, ref) {
  const reveal = useRevealOnFocus();
  return <AppTextInput ref={ref} {...iosNoAutofill(props.secureTextEntry)} {...props} onFocus={(e) => { reveal(); props.onFocus?.(e); }} />;
});

export const KeyboardAwareScrollView = forwardRef<ScrollView, ScrollViewProps & { footer?: ReactNode }>(function KeyboardAwareScrollView(
  { contentContainerStyle, onScroll, footer, children, ...props }, ref,
) {
  const scrollRef = useRef<ScrollView>(null);
  const viewportRef = useRef<View>(null);
  useImperativeHandle(ref, () => scrollRef.current as ScrollView);
  const offset = useRef(0);
  const keyboardTop = useRef<number | null>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const hasFooter = footer != null && footer !== false;

  const reveal = useCallback(() => {
    // Wait a frame so the extra bottom room (or the footer's new position) exists before scrolling into it.
    setTimeout(() => {
      const input = TextInput.State.currentlyFocusedInput();
      const top = keyboardTop.current;
      if (!input || top == null) return;
      const scrollToReveal = (limit: number) => input.measureInWindow((_x, y, _w, height) => {
        const overlap = y + height + GAP - limit;
        if (overlap > 0) scrollRef.current?.scrollTo({ y: offset.current + overlap, animated: true });
      });
      // With a footer the visible area ends where the scroll view ends (above the footer), not at the keyboard.
      if (hasFooter && viewportRef.current) viewportRef.current.measureInWindow((_x, y, _w, height) => scrollToReveal(Math.min(top, y + height)));
      else scrollToReveal(top);
    }, hasFooter ? 80 : Platform.OS === 'ios' ? 0 : 60);
  }, [hasFooter]);

  useEffect(() => {
    const show = Keyboard.addListener(SHOW, (e: KeyboardEvent) => {
      keyboardTop.current = e.endCoordinates.screenY;
      setKeyboardHeight(e.endCoordinates.height);
      reveal();
    });
    const hide = Keyboard.addListener(HIDE, () => {
      keyboardTop.current = null;
      setKeyboardHeight(0);
    });
    return () => { show.remove(); hide.remove(); };
  }, [reveal]);

  const handleScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = e.nativeEvent.contentOffset.y;
    onScroll?.(e);
  }, [onScroll]);

  const container = useMemo(() => {
    const flat = StyleSheet.flatten(contentContainerStyle) ?? {};
    const base = Number(flat.paddingBottom ?? flat.paddingVertical ?? flat.padding ?? 0);
    // With a footer the scroll view itself gets shorter when the keyboard opens, so it needs no extra room.
    return [flat, { paddingBottom: base + (hasFooter ? 0 : keyboardHeight) }];
  }, [contentContainerStyle, keyboardHeight, hasFooter]);

  const scroll = (
    <ScrollView ref={scrollRef} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
      scrollEventThrottle={16} {...props} style={[hasFooter && { flex: 1 }, props.style]} onScroll={handleScroll} contentContainerStyle={container}>
      {children}
    </ScrollView>
  );

  return (
    <KeyboardAwareContext.Provider value={reveal}>
      {hasFooter ? (
        <View style={{ flex: 1 }}>
          <View ref={viewportRef} style={{ flex: 1 }}>{scroll}</View>
          <View style={[styles.footer, { paddingBottom: keyboardHeight > 0 ? keyboardHeight + 12 : 32 }]}>{footer}</View>
        </View>
      ) : scroll}
    </KeyboardAwareContext.Provider>
  );
});

const styles = StyleSheet.create({
  footer: { paddingHorizontal: 24, paddingTop: 8 },
});
