import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Keyboard, PanResponder, StyleSheet, View, useWindowDimensions } from 'react-native';
import gestureHandler from '../utils/gestureHandler';

/**
 * Pages side by side that a finger drags between, the way the tabs of a
 * messaging app move: the page follows the finger, and the next one slides
 * in beside it.
 *
 *   <SwipePager
 *     index={index}                 the page showing
 *     count={pages.length}
 *     pageKey={(i) => pages[i].key}
 *     renderPage={(i) => …}
 *     onIndexChange={(i) => …}      a swipe settled on page i
 *   />
 *
 * Let go past a quarter of the width, or with a flick, and the next page
 * settles in; otherwise the page springs back. At the first and last page
 * the drag gives a little and springs back.
 *
 * Who gets a drag is decided by react-native-gesture-handler, on the UI
 * thread, as the finger moves: sideways first and the pages take it, up or
 * down first and the list under the finger scrolls. (Decided in JS instead,
 * the answer came too late on Android: a list scrolled as soon as the finger
 * drifted a few points up or down, so most swipes did nothing.) On a build
 * without the library the JS responder system still does it, less reliably.
 *
 * Only a drag toward a page that is there is taken: on the first page a
 * swipe to the right stays with what is under the finger (reply to a
 * message). Anything inside that scrolls sideways by itself (a chip row, a
 * photo strip) keeps its own swipe.
 * `edgeGuard` leaves a strip at the left edge alone, for the system's Back
 * swipe on a screen that has one.
 *
 * Pages are drawn lazily: the one showing, the ones beside it (so they are
 * there to be pulled in), and every one shown since, unless `keepVisited` is
 * false (a screen that redraws often keeps only the three). A change of `index`
 * from outside (a tab tapped) slides; a page further away slides in from its
 * own neighbour, so no page that was never drawn flashes past on the way.
 *
 * The pages move from JS, as the sheets' drag does (useSheetDrag), so a drag
 * that starts during a slide picks up from where the page is.
 */
// Gesture library: how far sideways before the pages take the drag, and how
// far up or down before they give it up (points).
const START_X = 10;
const GIVE_UP_Y = 20;
// JS fallback: a clearly sideways drag only.
const SIDEWAYS_START = 12;
const SIDEWAYS_RATIO = 1.8;
// Both: how far, or how fast (points per ms), to change page.
const SETTLE_AT = 0.25;
const FLICK = 0.45;
const EDGE_GIVE = 0.3;
const SLIDE_MS = 240;

const SwipePager = ({
  index,
  count,
  pageKey,
  renderPage,
  onIndexChange,
  enabled = true,
  edgeGuard = 0,
  keepVisited = true,
  style,
}) => {
  const window = useWindowDimensions();
  const [width, setWidth] = useState(window.width);
  const widthRef = useRef(width);
  widthRef.current = width;

  // The row's offset: -index * width when settled.
  const offset = useRef(new Animated.Value(-index * width)).current;
  const offsetNow = useRef(-index * width);
  useEffect(() => {
    const id = offset.addListener(({ value }) => {
      offsetNow.current = value;
    });
    return () => offset.removeListener(id);
  }, [offset]);

  // The latest props, for the drag handlers made once.
  const live = useRef({});
  live.current = { index, count, onIndexChange, enabled, edgeGuard };

  const slideTo = useCallback(
    (to, done) => {
      Animated.timing(offset, {
        toValue: -to * widthRef.current,
        duration: SLIDE_MS,
        useNativeDriver: false,
      }).start(({ finished }) => finished && done?.());
    },
    [offset]
  );

  // Pages drawn: the one showing and its neighbours, plus (keepVisited) every
  // one shown since. Worked out while drawing, so a page jumped to is there
  // on the first frame.
  const visited = useRef(new Set());
  visited.current.add(index);
  const isDrawn = (i) => Math.abs(i - index) <= 1 || (keepVisited && visited.current.has(i));

  // `index` moved without a swipe (a tab tapped, a card that opens a tab):
  // slide to a neighbour. A page further away slides in from the page beside
  // it on the side it came from, so every tab change moves the same way and
  // no far page flashes past. A swipe has already put it there.
  const shownIndex = useRef(index);
  useEffect(() => {
    if (shownIndex.current === index) return;
    const from = shownIndex.current;
    shownIndex.current = index;
    offset.stopAnimation();
    if (Math.abs(index - from) > 1) {
      const side = index > from ? index - 1 : index + 1;
      offset.setValue(-side * widthRef.current);
    }
    slideTo(index);
  }, [index, offset, slideTo]);

  // A new width (rotation, split screen): stay on the same page.
  useEffect(() => {
    offset.stopAnimation();
    offset.setValue(-shownIndex.current * width);
  }, [width, offset]);

  // What a drag does to the pages, whoever recognised it. `dx` is how far
  // the finger has moved since it went down; `vx` its speed (points per ms).
  const drag = useMemo(() => {
    let start = 0;
    let grabDx = 0;
    return {
      grab: (dx) => {
        offset.stopAnimation();
        start = offsetNow.current;
        // Count from where the drag was taken, so the page does not jump.
        grabDx = dx;
      },
      move: (dx) => {
        const w = widthRef.current;
        const last = live.current.count - 1;
        let next = start + (dx - grabDx);
        // Past the first or last page the drag only gives a little.
        if (next > 0) next *= EDGE_GIVE;
        else if (next < -last * w) next = -last * w + (next + last * w) * EDGE_GIVE;
        offset.setValue(next);
      },
      release: (dx, vx) => {
        const now = live.current;
        const w = widthRef.current;
        const moved = dx - grabDx;
        // A flick decides by its direction; a slow drag by how far it went.
        let to = now.index;
        if (vx < -FLICK) to = now.index + 1;
        else if (vx > FLICK) to = now.index - 1;
        else if (moved < -w * SETTLE_AT) to = now.index + 1;
        else if (moved > w * SETTLE_AT) to = now.index - 1;
        to = Math.max(0, Math.min(now.count - 1, to));
        if (to !== now.index) {
          // Already on its way there: the index change must not jump it.
          shownIndex.current = to;
          Keyboard.dismiss();
          now.onIndexChange?.(to);
        }
        slideTo(to);
      },
      cancel: () => slideTo(live.current.index),
    };
  }, [offset, slideTo]);

  const canBack = enabled && count > 1 && index > 0;
  const canNext = enabled && count > 1 && index < count - 1;

  // The gesture library's pan. It only starts toward a page that is there:
  // activeOffsetX with one number starts on that side only.
  const gesture = useMemo(() => {
    if (!gestureHandler) return null;
    let pan = gestureHandler.Gesture.Pan()
      .runOnJS(true)
      .enabled(canBack || canNext)
      .failOffsetY([-GIVE_UP_Y, GIVE_UP_Y])
      .onStart((e) => drag.grab(e.translationX))
      .onUpdate((e) => drag.move(e.translationX))
      .onEnd((e, success) => {
        if (success) drag.release(e.translationX, e.velocityX / 1000);
        else drag.cancel();
      });
    if (canBack && canNext) pan = pan.activeOffsetX([-START_X, START_X]);
    else if (canNext) pan = pan.activeOffsetX(-START_X);
    else pan = pan.activeOffsetX(START_X);
    if (edgeGuard > 0) pan = pan.hitSlop({ left: -edgeGuard });
    return pan;
  }, [canBack, canNext, edgeGuard, drag]);

  // The JS fallback, for a build without the gesture library.
  const pan = useMemo(() => {
    if (gestureHandler) return null;
    const sideways = (g) =>
      Math.abs(g.dx) > SIDEWAYS_START && Math.abs(g.dx) > Math.abs(g.dy) * SIDEWAYS_RATIO;
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => {
        const now = live.current;
        if (!now.enabled || now.count < 2 || g.x0 <= now.edgeGuard || !sideways(g)) return false;
        return g.dx < 0 ? now.index < now.count - 1 : now.index > 0;
      },
      // Once the pages are moving, they keep the finger.
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (_e, g) => drag.grab(g.dx),
      onPanResponderMove: (_e, g) => drag.move(g.dx),
      onPanResponderRelease: (_e, g) => drag.release(g.dx, g.vx),
      onPanResponderTerminate: () => drag.cancel(),
    });
  }, [drag]);

  const pages = [];
  for (let i = 0; i < count; i += 1) {
    const showing = i === index;
    pages.push(
      <View
        key={pageKey ? pageKey(i) : i}
        style={{ width }}
        // Pages off screen are not read out by a screen reader.
        importantForAccessibility={showing ? 'auto' : 'no-hide-descendants'}
        accessibilityElementsHidden={!showing}
      >
        {isDrawn(i) ? renderPage(i) : null}
      </View>
    );
  }

  const frame = (
    <View
      style={[styles.frame, style]}
      onLayout={(e) => {
        const next = Math.round(e.nativeEvent.layout.width);
        if (next > 0 && next !== widthRef.current) setWidth(next);
      }}
      {...(pan ? pan.panHandlers : null)}
    >
      <Animated.View
        style={[styles.row, { width: width * count, transform: [{ translateX: offset }] }]}
      >
        {pages}
      </Animated.View>
    </View>
  );

  if (!gesture) return frame;
  const { GestureDetector } = gestureHandler;
  return <GestureDetector gesture={gesture}>{frame}</GestureDetector>;
};

const styles = StyleSheet.create({
  frame: { flex: 1, overflow: 'hidden' },
  row: { flex: 1, flexDirection: 'row' },
});

export default SwipePager;
