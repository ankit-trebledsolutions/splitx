import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet } from 'react-native';

/**
 * An on/off switch drawn by the app, with the same props as React Native's
 * Switch (value, onValueChange, trackColor, thumbColor, ios_backgroundColor,
 * disabled). The system switch on iOS 26 draws larger than the box React
 * Native gives it, so it sat high and off-centre in its row; this one is
 * always 51 x 31 and centres like any other view, on iOS and Android alike.
 */
const WIDTH = 51;
const HEIGHT = 31;
const THUMB = 27;

const AppSwitch = ({
  value,
  onValueChange,
  trackColor,
  thumbColor = '#FFFFFF',
  ios_backgroundColor: offColor,
  disabled = false,
  style,
  accessibilityLabel,
}) => {
  const on = useRef(new Animated.Value(value ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(on, { toValue: value ? 1 : 0, duration: 160, useNativeDriver: false }).start();
  }, [value, on]);

  const off = trackColor?.false ?? offColor ?? 'rgba(120,120,128,0.32)';
  const lit = trackColor?.true ?? '#34C759';

  return (
    <Pressable
      onPress={() => !disabled && onValueChange?.(!value)}
      hitSlop={8}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityState={{ checked: Boolean(value), disabled }}
      accessibilityLabel={accessibilityLabel}
      style={[styles.box, disabled && styles.disabled, style]}
    >
      <Animated.View
        style={[styles.track, { backgroundColor: on.interpolate({ inputRange: [0, 1], outputRange: [off, lit] }) }]}
      >
        <Animated.View
          style={[
            styles.thumb,
            {
              backgroundColor: thumbColor,
              transform: [{ translateX: on.interpolate({ inputRange: [0, 1], outputRange: [2, WIDTH - THUMB - 2] }) }],
            },
          ]}
        />
      </Animated.View>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  box: { width: WIDTH, height: HEIGHT },
  disabled: { opacity: 0.5 },
  track: { width: WIDTH, height: HEIGHT, borderRadius: HEIGHT / 2, justifyContent: 'center' },
  thumb: {
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
});

export default AppSwitch;
