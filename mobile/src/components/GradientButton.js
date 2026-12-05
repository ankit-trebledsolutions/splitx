import React from 'react';
import { TouchableOpacity, Text, ActivityIndicator, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { radius, spacing, useTheme } from '../theme';

/**
 * Two designs:
 *  - default: flat #4A8CFF → #00E5A0 gradient, no glow
 *  - glow:    #00C4D0 → #00E5A0 gradient with a soft glow (e.g. "Save Task")
 *  - pill:    the default gradient as a tall, fully rounded button (Tasks screens)
 *  - small:   with pill, a shorter one (the Just me screens)
 */
const GradientButton = ({ title, onPress, loading = false, glow = false, pill = false, small = false, style }) => {
  const theme = useTheme();
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={loading}
      activeOpacity={0.85}
      style={[glow && styles.glow, style]}
    >
      <LinearGradient
        colors={glow ? theme.glowGradient : theme.gradient}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={[styles.button, glow && styles.buttonGlow, pill && styles.buttonPill, pill && small && styles.buttonSmall]}
      >
        {loading ? (
          <ActivityIndicator color="#04121C" />
        ) : (
          <Text
            style={[styles.text, pill && styles.textPill, pill && small && styles.textSmall]}
            numberOfLines={small ? 1 : undefined}
            maxFontSizeMultiplier={small ? 1.2 : undefined}
          >
            {title}
          </Text>
        )}
      </LinearGradient>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  button: {
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonGlow: { borderRadius: radius.lg + 4 },
  buttonPill: { borderRadius: 30, height: 58, paddingVertical: 0 },
  textPill: { fontSize: 18, fontWeight: '800' },
  buttonSmall: { borderRadius: 23, height: 46 },
  textSmall: { fontSize: 15 },
  glow: {
    shadowColor: '#00E5A0',
    shadowOpacity: 0.5,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 4 },
    elevation: 12,
  },
  text: { color: '#04121C', fontSize: 17, fontWeight: '700' },
});

export default GradientButton;
