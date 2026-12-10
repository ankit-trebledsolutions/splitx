import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';

// A page title that scrolls away with the list while its tabs stay pinned at
// the top (My Groups, Expenses). The header floats over the list: `top`
// slides up as the list scrolls, `sticky` stops at the top. The list gets
// `onScroll`, `padTop` (room for the header) and scrollEventThrottle 16.
// Pulling down to refresh moves the header down with the list, so the
// spinner shows above it.
export const useCollapsingHeader = () => {
  const scrollY = useRef(new Animated.Value(0)).current;
  const [topH, setTopH] = useState(0);
  const [stickyH, setStickyH] = useState(0);
  const onScroll = useMemo(
    () => Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true }),
    [scrollY]
  );
  const range = Math.max(topH, 1);
  const translateY = scrollY.interpolate({
    inputRange: [-400, 0, range],
    outputRange: [400, 0, -range],
    extrapolate: 'clamp',
  });
  // A new list (another tab) starts at the top, so the title shows again.
  const reset = useCallback(() => scrollY.setValue(0), [scrollY]);
  const onTopLayout = useCallback((e) => setTopH(Math.round(e.nativeEvent.layout.height)), []);
  const onStickyLayout = useCallback((e) => setStickyH(Math.round(e.nativeEvent.layout.height)), []);
  return { onScroll, translateY, reset, padTop: topH + stickyH, onTopLayout, onStickyLayout };
};

const CollapsingHeader = ({ header, top, sticky, background }) => (
  <Animated.View
    pointerEvents="box-none"
    style={[styles.wrap, { transform: [{ translateY: header.translateY }] }]}
  >
    <View onLayout={header.onTopLayout} style={{ backgroundColor: background }}>
      {top}
    </View>
    <View onLayout={header.onStickyLayout} style={{ backgroundColor: background }}>
      {sticky}
    </View>
  </Animated.View>
);

const styles = StyleSheet.create({
  wrap: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10, elevation: 10 },
});

export default CollapsingHeader;
