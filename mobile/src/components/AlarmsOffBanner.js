import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { ensureAlarmPermissions } from './AlarmPermissionSheet';
import { getAlarmPermissions, syncReminderAlarms } from '../utils/reminderAlarms';
import { radius, spacing, useStyles, useTheme } from '../theme';

/**
 * Shown above a list of reminders while this phone is missing a permission
 * reminders need: "Alarms are not allowed...". A tap opens the permission
 * sheet (which asks, or sends the person to Settings if they said no before).
 * Re-checked when the screen comes back into view and when the app returns
 * from Settings. Shows nothing while everything is allowed.
 */
const AlarmsOffBanner = ({ style }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const [state, setState] = useState(null);

  const read = useCallback(async () => {
    try {
      setState(await getAlarmPermissions());
    } catch {
      setState(null);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      read();
    }, [read])
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') read();
    });
    return () => sub.remove();
  }, [read]);

  if (!state || state.complete) return null;

  // No alarms on this phone (older iPhone): it all rests on notifications.
  const message = !state.alarms
    ? 'Notifications are off, so your reminders will not reach you on this phone.'
    : !state.notifications
      ? 'Notifications are off, so some reminders may not reach you on this phone.'
      : 'You have not allowed alarms, so reminders may not ring on this phone.';

  const allow = async () => {
    const allowed = await ensureAlarmPermissions();
    await read();
    if (allowed) syncReminderAlarms();
  };

  return (
    <TouchableOpacity
      style={[styles.banner, style]}
      activeOpacity={0.85}
      onPress={allow}
      accessibilityRole="button"
      accessibilityHint="Opens the permission settings for reminder alarms"
    >
      <Ionicons name="alarm-outline" size={20} color={theme.warning} />
      <Text style={styles.text}>{message}</Text>
      <Text style={styles.action}>Allow</Text>
    </TouchableOpacity>
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      marginHorizontal: spacing.lg,
      marginTop: spacing.sm,
      marginBottom: spacing.xs,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm + 2,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: `${theme.warning}66`,
      backgroundColor: `${theme.warning}1A`,
    },
    text: { flex: 1, color: theme.text, fontSize: 13, lineHeight: 18 },
    action: { color: theme.warning, fontSize: 13, fontWeight: '800' },
  });

export default AlarmsOffBanner;
