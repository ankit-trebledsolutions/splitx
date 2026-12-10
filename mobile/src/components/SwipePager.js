import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Keyboard, PanResponder, StyleSheet, View, useWindowDimensions } from 'react-native';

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
 * Only a clearly sideways drag toward a page that is there is taken, so
 * lists still scroll up and down.
 * Anything inside that slides sideways by itself keeps its own swipe: it is
 * asked first (a swipe-to-reply bubble, a swipeable row), or it is a native
 * scroll view that starts on its own (a chip row, a photo strip).
 * `edgeGuard` leaves a strip at the left edge alone, for the system's Back
 * swipe on a screen that has one.
 *
 * Pages are drawn lazily: the one showing, the ones beside it (so they are
 * there to be pulled in), and every one shown since, unless `keepVisited` is
 * false (a screen that redraws often keeps only the three). A change of `index`
 * from outside (a tab tapped) slides to a page beside it and jumps to one
 * further away, so no page that was never drawn flashes past on the way.
 *
 * Driven from JS, as the sheets' drag is (useSheetDrag), so a drag that
 * starts during a slide picks up from where the page is.
 */
const SIDEWAYS_START = 12;
const SIDEWAYS_RATIO = 1.8;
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

  // The latest props, for the pan handlers made once.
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
  // slide to a neighbour, jump further. A swipe has already put it there.
  const shownIndex = useRef(index);
  useEffect(() => {
    if (shownIndex.current === index) return;
    const from = shownIndex.current;
    shownIndex.current = index;
    offset.stopAnimation();
    if (Math.abs(index - from) === 1) slideTo(index);
    else offset.setValue(-index * widthRef.current);
  }, [index, offset, slideTo]);

  // A new width (rotation, split screen): stay on the same page.
  useEffect(() => {
    offset.stopAnimation();
    offset.setValue(-shownIndex.current * width);
  }, [width, offset]);

  const pan = useMemo(() => {
    let start = 0;
    let grabDx = 0;
    const sideways = (g) =>
      Math.abs(g.dx) > SIDEWAYS_START && Math.abs(g.dx) > Math.abs(g.dy) * SIDEWAYS_RATIO;
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => {
        const now = live.current;
        if (!now.enabled || now.count < 2 || g.x0 <= now.edgeGuard || !sideways(g)) return false;
        // Only toward a page that is there: a right swipe on the first page
        // stays with whatever is under the finger (reply to a message).
        return g.dx < 0 ? now.index < now.count - 1 : now.index > 0;
      },
      // Once the pages are moving, they keep the finger.
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (_e, g) => {
        offset.stopAnimation();
        start = offsetNow.current;
        // Count from where the drag was taken, so the page does not jump.
        grabDx = g.dx;
      },
      onPanResponderMove: (_e, g) => {
        const w = widthRef.current;
        const last = live.current.count - 1;
        let next = start + (g.dx - grabDx);
        // Past the first or last page the drag only gives a little.
        if (next > 0) next *= EDGE_GIVE;
        else if (next < -last * w) next = -last * w + (next + last * w) * EDGE_GIVE;
        offset.setValue(next);
      },
      onPanResponderRelease: (_e, g) => {
        const now = live.current;
        const w = widthRef.current;
        const moved = g.dx - grabDx;
        // A flick decides by its direction; a slow drag by how far it went.
        let to = now.index;
        if (g.vx < -FLICK) to = now.index + 1;
        else if (g.vx > FLICK) to = now.index - 1;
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
      onPanResponderTerminate: () => {
        slideTo(live.current.index);
      },
    });
  }, [offset, slideTo]);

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

  return (
    <View
      style={[styles.frame, style]}
      onLayout={(e) => {
        const next = Math.round(e.nativeEvent.layout.width);
        if (next > 0 && next !== widthRef.current) setWidth(next);
      }}
      {...pan.panHandlers}
    >
      <Animated.View
        style={[styles.row, { width: width * count, transform: [{ translateX: offset }] }]}
      >
        {pages}
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  frame: { flex: 1, overflow: 'hidden' },
  row: { flex: 1, flexDirection: 'row' },
});

export default SwipePager;
