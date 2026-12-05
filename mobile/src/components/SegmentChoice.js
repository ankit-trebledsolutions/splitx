import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { radius, spacing, useStyles, useTheme } from '../theme';

/**
 * The two- or three-way switch of the add-reminder design ("Who should be
 * reminded?  Everyone | Just Me"): one lit segment for the choice made.
 * Shared by the reminder sheet and the task sheet so both look the same.
 *
 *   options   [{ value, label, icon? }]
 *   disabled  shown dimmed, cannot be changed (not the creator's reminder)
 */
const SegmentChoice = ({ options, value, onChange, disabled = false, style }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <View style={[styles.segment, disabled && styles.segmentLocked, style]}>
      {options.map((option) => {
        const active = value === option.value;
        return (
          <TouchableOpacity
            key={option.value}
            style={[styles.segmentItem, active && styles.segmentItemActive]}
            activeOpacity={0.8}
            disabled={disabled}
            onPress={() => onChange(option.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected: active, disabled }}
            accessibilityLabel={option.label}
          >
            {option.icon ? (
              <Ionicons name={option.icon} size={14} color={active ? theme.text : theme.textMuted} />
            ) : null}
            <Text style={[styles.segmentText, active && styles.segmentTextActive]} numberOfLines={1}>
              {option.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  segment: {
    flexDirection: 'row',
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.md + 2,
    padding: 3,
    marginBottom: spacing.md,
  },
  segmentLocked: { opacity: 0.55 },
  segmentItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radius.md - 2,
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: 4,
  },
  segmentItemActive: { backgroundColor: theme.overlay },
  segmentText: { color: theme.textMuted, fontSize: 13, fontWeight: '600', flexShrink: 1 },
  segmentTextActive: { color: theme.text },
});

export default SegmentChoice;
