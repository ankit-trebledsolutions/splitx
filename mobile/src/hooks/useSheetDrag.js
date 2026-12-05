import { useEffect, useMemo, useRef } from 'react';
import { Animated, Dimensions, PanResponder } from 'react-native';

/**
 * Lets a bottom sheet be pulled down by its top (the grabber "–" and the
 * title row) and closed that way, as a phone's own sheets are.
 *
 *   const drag = useSheetDrag({ visible, onClose, enabled });
 *   <Animated.View style={[styles.sheet, drag.sheetStyle]}>
 *     <View {...drag.handleProps}>  grabber + title  </View>
 *     <ScrollView>…</ScrollView>
 *
 * The sheet follows the finger down (never up). Let go past a third of the
 * way, or with a flick, and it slides off and `onClose` is called; otherwise
 * it springs back. Only the top takes the drag: the body scrolls as before,
 * and wheels and lists inside it are untouched (see sheet-scroll notes in
 * FormSheet: no touch handler may sit around the scroll view).
 */
const CLOSE_AT = 110;
const FLICK = 0.9;

const useSheetDrag = ({ visible, onClose, enabled = true }) => {
  const drag = useRef(new Animated.Value(0)).current;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Off while the sheet must stay (a save or delete under way).
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  // Every opening starts where it should, whatever the last one ended on.
  useEffect(() => {
    if (visible) drag.setValue(0);
  }, [visible, drag]);

  const pan = useMemo(
    () =>
      PanResponder.create({
        // A tap on a button in the header (close, ⋯) stays that button's.
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, g) =>
          enabledRef.current && g.dy > 4 && Math.abs(g.dy) > Math.abs(g.dx),
        onMoveShouldSetPanResponderCapture: (_, g) =>
          enabledRef.current && g.dy > 8 && Math.abs(g.dy) > Math.abs(g.dx) * 1.5,
        onPanResponderTerminationRequest: () => false,
        onPanResponderMove: (_, g) => drag.setValue(Math.max(0, g.dy)),
        onPanResponderRelease: (_, g) => {
          if (g.dy > CLOSE_AT || (g.vy > FLICK && g.dy > 20)) {
            Animated.timing(drag, {
              toValue: Dimensions.get('window').height,
              duration: 200,
              useNativeDriver: true,
            }).start(() => closeRef.current?.());
          } else {
            Animated.spring(drag, { toValue: 0, useNativeDriver: true, bounciness: 4 }).start();
          }
        },
        onPanResponderTerminate: () => {
          Animated.spring(drag, { toValue: 0, useNativeDriver: true }).start();
        },
      }),
    [drag]
  );

  return {
    sheetStyle: { transform: [{ translateY: drag }] },
    handleProps: { ...pan.panHandlers, collapsable: false },
  };
};

export default useSheetDrag;
