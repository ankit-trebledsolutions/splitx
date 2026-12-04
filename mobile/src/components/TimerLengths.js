import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DurationWheel } from './TimeWheel';
import { tasksLook } from './tasksUi';
import { useStyles, useTheme } from '../theme';
import { TIMER_PRESETS, minutesLabel } from '../utils/taskLists';

/**
 * How long a focus timer runs: the usual lengths as chips, and "Custom" for
 * any other, picked on an hours-and-minutes wheel. The one chooser for the
 * new-task sheet, the task screen and the running timer, so they look alike.
 *
 *   value     minutes now chosen (null: none yet)
 *   onChange  called with the minutes picked
 *   live      true: the wheel reports every change, and its link only closes
 *             it (a form that saves later). false: nothing is reported until
 *             the link is pressed (a screen that starts the timer at once).
 *   confirmLabel  the wheel's link when not live: "Start", "Set"
 *   startIcon     a play mark on each chip, where a tap starts the timer
 *   center        the chips sit in the middle of the row
 */
const TimerLengths = ({ value, onChange, live = false, confirmLabel = 'Done', startIcon = false, center = false, style }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const isPreset = TIMER_PRESETS.includes(value);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value ?? 25);

  // A length chosen elsewhere (the timer restarted, the form re-seeded).
  useEffect(() => {
    if (value) setDraft(value);
  }, [value]);

  const pickPreset = (minutes) => {
    setOpen(false);
    onChange(minutes);
  };

  const turn = (minutes) => {
    setDraft(minutes);
    if (live) onChange(minutes);
  };

  const confirm = () => {
    setOpen(false);
    if (!live) onChange(draft);
  };

  const customOn = open || (Boolean(value) && !isPreset);

  return (
    <View style={style}>
      <View style={[styles.wrap, center && styles.wrapCenter]}>
        {TIMER_PRESETS.map((minutes) => {
          const on = !open && value === minutes;
          return (
            <TouchableOpacity
              key={minutes}
              style={[styles.chip, on && styles.chipOn]}
              activeOpacity={0.8}
              onPress={() => pickPreset(minutes)}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${minutesLabel(minutes)} timer`}
            >
              {startIcon ? <Ionicons name="play" size={11} color={on ? styles.chipTextOn.color : theme.textMuted} /> : null}
              <Text style={[styles.chipText, on && styles.chipTextOn]}>{minutesLabel(minutes)}</Text>
            </TouchableOpacity>
          );
        })}
        <TouchableOpacity
          style={[styles.chip, customOn && styles.chipOn]}
          activeOpacity={0.8}
          onPress={() => setOpen((was) => !was)}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel="Choose another length"
        >
          <Ionicons name="options-outline" size={14} color={customOn ? styles.chipTextOn.color : theme.textMuted} />
          <Text style={[styles.chipText, customOn && styles.chipTextOn]}>
            {!open && value && !isPreset ? minutesLabel(value) : 'Custom'}
          </Text>
        </TouchableOpacity>
      </View>

      {open ? (
        <View style={styles.wheel}>
          <DurationWheel minutes={draft} onChange={turn} onDone={confirm} doneLabel={live ? 'Done' : confirmLabel} />
        </View>
      ) : null}
    </View>
  );
};

const makeStyles = (theme) => {
  const look = tasksLook(theme);
  return StyleSheet.create({
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    wrapCenter: { justifyContent: 'center' },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      height: 44,
      borderRadius: 22,
      borderWidth: 1.5,
      borderColor: look.cardBorder,
      backgroundColor: theme.isDark ? '#181C22' : '#F1F4F8',
      paddingHorizontal: 16,
    },
    chipOn: { borderColor: look.greenBorder, backgroundColor: look.greenTint },
    chipText: { color: theme.text, fontSize: 15, fontWeight: '700' },
    chipTextOn: { color: look.green },
    wheel: { marginTop: 12 },
  });
};

export default TimerLengths;
