import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { makeSheetStyles } from './FormSheet';
import CalendarPanel from './CalendarPanel';
import TimeWheel from './TimeWheel';
import { spacing, useStyles, useTheme } from '../theme';
import { formatTime } from '../utils/format';

const dateLabel = (date) =>
  date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

// The middle of the date or time chip. Tapping it drops the picker down.
const StepValue = ({ icon, text, open, onPress, label }) => {
  const theme = useTheme();
  const sheetStyles = useStyles(makeSheetStyles);
  return (
    <TouchableOpacity
      style={sheetStyles.stepValue}
      onPress={onPress}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: open }}
    >
      <Ionicons name={icon} size={14} color={theme.accentGreen} />
      <Text style={sheetStyles.stepText}>{text}</Text>
      <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={12} color={theme.textMuted} style={styles.stepCaret} />
    </TouchableOpacity>
  );
};

/**
 * The DATE and TIME chips of the add-reminder design, with the calendar or
 * the time wheels dropping down under them. Used by the reminder sheet and
 * the task sheet, so both look and work the same.
 *
 *   value        a Date
 *   onChange     (next: Date, part: 'date' | 'time') => void
 *   labelStyle   the sheet's own heading style for "Date" and "Time"
 *
 * The chevrons step a day, or half an hour.
 */
const DateTimeFields = ({ value, onChange, labelStyle, allowPast = false }) => {
  const theme = useTheme();
  const sheetStyles = useStyles(makeSheetStyles);
  // Which picker is dropped down: 'date', 'time' or null.
  const [picker, setPicker] = useState(null);
  const toggle = (which) => setPicker((current) => (current === which ? null : which));

  const shiftDate = (days) => {
    const next = new Date(value);
    next.setDate(next.getDate() + days);
    onChange(next, 'date');
  };

  const shiftTime = (minutes) => {
    const next = new Date(value);
    next.setMinutes(next.getMinutes() + minutes);
    onChange(next, 'time');
  };

  return (
    <>
      <View style={[sheetStyles.row, styles.whenRow]}>
        <View style={styles.half}>
          <Text style={[sheetStyles.label, labelStyle]}>Date</Text>
          <View style={[sheetStyles.stepper, styles.stepperTight, picker === 'date' && styles.stepperOpen]}>
            <TouchableOpacity onPress={() => shiftDate(-1)} style={sheetStyles.stepButton} accessibilityLabel="A day earlier">
              <Ionicons name="chevron-back" size={16} color={theme.textMuted} />
            </TouchableOpacity>
            <StepValue
              icon="calendar-outline"
              text={dateLabel(value)}
              open={picker === 'date'}
              onPress={() => toggle('date')}
              label="Pick the date"
            />
            <TouchableOpacity onPress={() => shiftDate(1)} style={sheetStyles.stepButton} accessibilityLabel="A day later">
              <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.half}>
          <Text style={[sheetStyles.label, labelStyle]}>Time</Text>
          <View style={[sheetStyles.stepper, styles.stepperTight, picker === 'time' && styles.stepperOpen]}>
            <TouchableOpacity onPress={() => shiftTime(-30)} style={sheetStyles.stepButton} accessibilityLabel="Half an hour earlier">
              <Ionicons name="chevron-back" size={16} color={theme.textMuted} />
            </TouchableOpacity>
            <StepValue
              icon="time-outline"
              text={formatTime(value)}
              open={picker === 'time'}
              onPress={() => toggle('time')}
              label="Pick the time"
            />
            <TouchableOpacity onPress={() => shiftTime(30)} style={sheetStyles.stepButton} accessibilityLabel="Half an hour later">
              <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
            </TouchableOpacity>
          </View>
        </View>
      </View>

      {/* Each panel scrolls itself into sight when it opens (RevealContext). */}
      {picker === 'date' ? (
        <CalendarPanel
          value={value}
          allowPast={allowPast}
          onChange={(next) => onChange(next, 'date')}
          onDone={() => setPicker(null)}
        />
      ) : null}
      {picker === 'time' ? (
        <TimeWheel value={value} onChange={(next) => onChange(next, 'time')} onDone={() => setPicker(null)} />
      ) : null}
    </>
  );
};

const styles = StyleSheet.create({
  half: { flex: 1 },
  stepperTight: { marginBottom: 0 },
  stepperOpen: { borderColor: 'rgba(0,196,208,0.55)' },
  stepCaret: { marginLeft: 2 },
  whenRow: { marginBottom: spacing.sm },
});

export default DateTimeFields;
