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
 *
 * The body can close it too: spread `drag.pullProps` on the sheet's
 * ScrollView. Pulled down past its top and let go (iOS lets a scroll view
 * stretch past its top), the sheet closes the same way. It is read only when
 * the finger lifts, so wheels and pickers inside are not touched.
 *
 * A sheet that is only a list of choices (Who is this for?, a category list)
 * can follow the finger from anywhere: `drag.bodyProps` on the sheet and
 * `drag.listProps` on its list. A downward drag anywhere moves the sheet
 * while the list is at its top; once the list is scrolled, it scrolls back
 * first. Not for sheets with wheels or text to drag in.
 */
const CLOSE_AT = 110;
const FLICK = 0.9;
// How far the body must be pulled past its top (or flicked) to close.
const PULL_CLOSE_AT = 70;

const useSheetDrag = ({ visible, onClose, enabled = true }) => {
  const drag = useRef(new Animated.Value(0)).current;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Off while the sheet must stay (a save or delete under way).
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  // Whether the sheet's list is scrolled to its top (see bodyProps).
  const atTop = useRef(true);

  // Every opening starts where it should, whatever the last one ended on.
  // Put the sheet back in place the moment it opens again, before it draws.
  // (Driven from JS, not the native driver: a native-driven value kept the
  // last "slid away" position after a swipe close, so the next opening showed
  // only the dark backdrop with the sheet still off screen.)
  const wasVisible = useRef(visible);
  if (visible && !wasVisible.current) {
    drag.stopAnimation();
    drag.setValue(0);
    atTop.current = true;
  }
  wasVisible.current = visible;
  useEffect(() => {
    if (visible) drag.setValue(0);
  }, [visible, drag]);

  const slideAway = useMemo(
    () => () =>
      Animated.timing(drag, {
        toValue: Dimensions.get('window').height,
        duration: 200,
        useNativeDriver: false,
      }).start(() => closeRef.current?.()),
    [drag]
  );

  const pullProps = useMemo(
    () => ({
      alwaysBounceVertical: true,
      onScrollEndDrag: (e) => {
        const y = e.nativeEvent.contentOffset?.y ?? 0;
        const vy = e.nativeEvent.velocity?.y ?? 0;
        if (!enabledRef.current) return;
        if (y < -PULL_CLOSE_AT || (y < -20 && vy < -1)) slideAway();
      },
    }),
    [slideAway]
  );

  const makePan = (when) =>
      PanResponder.create({
        // A tap on a button in the header (close, ⋯) stays that button's.
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, g) =>
          enabledRef.current && when() && g.dy > 4 && Math.abs(g.dy) > Math.abs(g.dx),
        onMoveShouldSetPanResponderCapture: (_, g) =>
          enabledRef.current && when() && g.dy > 8 && Math.abs(g.dy) > Math.abs(g.dx) * 1.5,
        onPanResponderTerminationRequest: () => false,
        onPanResponderMove: (_, g) => drag.setValue(Math.max(0, g.dy)),
        onPanResponderRelease: (_, g) => {
          if (g.dy > CLOSE_AT || (g.vy > FLICK && g.dy > 20)) {
            slideAway();
          } else {
            Animated.spring(drag, { toValue: 0, useNativeDriver: false, bounciness: 4 }).start();
          }
        },
        onPanResponderTerminate: () => {
          Animated.spring(drag, { toValue: 0, useNativeDriver: false }).start();
        },
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pan = useMemo(() => makePan(() => true), [drag, slideAway]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const bodyPan = useMemo(() => makePan(() => atTop.current), [drag, slideAway]);

  const listProps = useMemo(
    () => ({
      ...pullProps,
      scrollEventThrottle: 16,
      onScroll: (e) => {
        atTop.current = (e.nativeEvent.contentOffset?.y ?? 0) <= 0;
      },
    }),
    [pullProps]
  );

  return {
    pullProps,
    listProps,
    bodyProps: { ...bodyPan.panHandlers, collapsable: false },
    sheetStyle: { transform: [{ translateY: drag }] },
    handleProps: { ...pan.panHandlers, collapsable: false },
  };
};

export default useSheetDrag;
