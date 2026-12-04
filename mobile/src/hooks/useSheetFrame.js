import { useCallback, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import useKeyboardLift from './useKeyboardLift';

/**
 * Keeps a bottom sheet inside the part of the screen that can be seen, so its
 * body scrolls and its last rows and button can always be reached.
 *
 * A sheet is as tall as its content up to a limit, and scrolls past that. The
 * limit here is counted in real pixels: the Modal's height, less the status
 * bar, less the keyboard. (A percentage could not know about the keyboard:
 * the app draws edge-to-edge, so on Android the window stays full height when
 * the keyboard opens, and the bottom of a long form sat behind it.)
 *
 * Usage, in a Modal:
 *   const frame = useSheetFrame();
 *   <View style={styles.backdrop} {...frame.backdropProps}>      flex: 1, justifyContent: 'flex-end'
 *     <KeyboardAvoidingView behavior={ios ? 'padding' : undefined} style={frame.wrapStyle}>
 *       <View style={styles.sheet}>                               flexShrink: 1
 *         ...header, <ScrollView>, button
 *
 * `gap` is the space kept between the status bar and the sheet's top.
 * On Android the wrapper is lifted over the keyboard here; on iOS the
 * KeyboardAvoidingView does that, and `lift` stays 0.
 */
const useSheetFrame = (gap = 12) => {
  const insets = useSafeAreaInsets();
  const { lift, ref } = useKeyboardLift();
  const [height, setHeight] = useState(0);
  const onLayout = useCallback((event) => setHeight(Math.round(event.nativeEvent.layout.height)), []);

  const room = height ? Math.max(height - lift - insets.top - gap, 160) : null;

  return {
    lift,
    keyboardOpen: lift > 0,
    backdropProps: { ref, onLayout, collapsable: false },
    wrapStyle: [{ marginBottom: lift }, room ? { maxHeight: room } : { maxHeight: '92%' }],
  };
};

export default useSheetFrame;
