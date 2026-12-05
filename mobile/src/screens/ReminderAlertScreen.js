import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, Animated, Easing, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fetchMyReminders } from '../api/reminders.api';
import { repeatOf } from '../utils/reminderAlarms';
import { useAuth } from '../context/AuthContext';
import { radius, spacing, useTheme } from '../theme';

/**
 * The branded reminder screen. Opens when someone taps "Open" on a ringing
 * alarm (iOS AlarmKit, or the Android alarm screen): what the reminder is,
 * which group it is for, who set it and when, over the Daizo gradient.
 *
 * Route params: { alarm } as the alarm module saved it
 *   { id, title, body, groupId, groupName, taskId, fireAt, repeatMs }
 * The rest (who set it, its notes as they are now) is read from the server.
 */

const INK = '#04121C';

const timeLabel = (ms) =>
  ms
    ? new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : '';

const dayLabel = (ms) =>
  ms ? new Date(ms).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' }) : '';

// Who made a reminder, whatever shape the server sends it in.
const setByName = (reminder) =>
  reminder?.createdBy?.name ??
  reminder?.createdByName ??
  reminder?.user?.name ??
  reminder?.owner?.name ??
  null;

const Ring = ({ delay }) => {
  const value = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(delay),
        Animated.timing(value, {
          toValue: 1,
          duration: 2400,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [delay, value]);
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.ring,
        {
          opacity: value.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 0.55, 0] }),
          transform: [{ scale: value.interpolate({ inputRange: [0, 1], outputRange: [0.6, 2.4] }) }],
        },
      ]}
    />
  );
};

const ReminderAlertScreen = ({ navigation, route }) => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const alarm = route.params?.alarm ?? {};
  const [reminder, setReminder] = useState(null);

  const wiggle = useRef(new Animated.Value(0)).current;
  const rise = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.spring(rise, { toValue: 1, friction: 7, tension: 50, useNativeDriver: true }).start();
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(wiggle, { toValue: 1, duration: 70, useNativeDriver: true }),
        Animated.timing(wiggle, { toValue: -1, duration: 140, useNativeDriver: true }),
        Animated.timing(wiggle, { toValue: 1, duration: 140, useNativeDriver: true }),
        Animated.timing(wiggle, { toValue: 0, duration: 70, useNativeDriver: true }),
        Animated.delay(1100),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [rise, wiggle]);

  // The latest copy from the server: who set it, and notes edited since.
  useEffect(() => {
    let cancelled = false;
    if (!alarm.id) return undefined;
    fetchMyReminders()
      .then((list) => {
        if (!cancelled) setReminder(list.find((item) => String(item._id) === String(alarm.id)) ?? null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [alarm.id]);

  const title = reminder?.title ?? alarm.title ?? 'Reminder';
  const notes = reminder?.subtitle ?? alarm.body ?? '';
  const groupName = reminder?.groupName ?? alarm.groupName ?? null;
  const groupId = alarm.groupId ?? (reminder?.group ? String(reminder.group) : null);
  const taskId = alarm.taskId ?? (reminder?.task ? String(reminder.task) : null);
  const at = Number(alarm.fireAt) || (reminder?.remindAt ? new Date(reminder.remindAt).getTime() : 0);
  // ' · every day' / ' · every week' / ' · every month', from the reminder or else the alarm's interval.
  const repeat = reminder ? repeatOf(reminder) : Number(alarm.repeatMs) >= 7 * 86400000 ? 'weekly' : Number(alarm.repeatMs) > 0 ? 'daily' : null;
  const repeatLine = { daily: ' · every day', weekly: ' · every week', monthly: ' · every month' }[repeat] ?? '';
  const forEveryone = (reminder?.scope ?? (groupId ? 'group' : 'me')) === 'group';
  const setBy = setByName(reminder);
  const setByLabel = setBy
    ? user?.name && setBy === user.name
      ? 'Set by you'
      : `Set by ${setBy}`
    : null;

  const openTarget = () => {
    if (taskId) navigation.replace('TaskDetail', { taskId });
    else if (groupId) navigation.replace('GroupChat', { groupId, initialTab: 'reminders' });
    else navigation.replace('Reminders');
  };

  return (
    <LinearGradient
      colors={theme.gradient}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.fill, { paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + spacing.lg }]}
    >
      <TouchableOpacity
        style={[styles.close, { top: insets.top + spacing.sm }]}
        onPress={navigation.goBack}
        hitSlop={12}
        accessibilityLabel="Close"
      >
        <Ionicons name="close" size={24} color={INK} />
      </TouchableOpacity>

      <View style={styles.hero}>
        <Ring delay={0} />
        <Ring delay={800} />
        <Ring delay={1600} />
        <Animated.View
          style={[
            styles.bell,
            {
              transform: [
                { rotate: wiggle.interpolate({ inputRange: [-1, 1], outputRange: ['-14deg', '14deg'] }) },
              ],
            },
          ]}
        >
          <Ionicons name="alarm" size={52} color={INK} />
        </Animated.View>
      </View>

      <Animated.View
        style={[
          styles.card,
          {
            opacity: rise,
            transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [40, 0] }) }],
          },
        ]}
      >
        <Text style={styles.time}>{timeLabel(at)}</Text>
        <Text style={styles.day}>
          {dayLabel(at)}
          {repeatLine}
        </Text>

        <Text style={styles.title} numberOfLines={3}>
          {title}
        </Text>
        {notes ? <Text style={styles.notes}>{notes}</Text> : null}

        <View style={styles.chips}>
          {groupName ? (
            <View style={styles.chip}>
              <Ionicons name="people" size={13} color={INK} />
              <Text style={styles.chipText} numberOfLines={1}>
                {groupName}
              </Text>
            </View>
          ) : null}
          <View style={styles.chip}>
            <Ionicons name={forEveryone ? 'megaphone' : 'person'} size={13} color={INK} />
            <Text style={styles.chipText}>{forEveryone ? 'For everyone' : 'Just you'}</Text>
          </View>
          {setByLabel ? (
            <View style={styles.chip}>
              <Ionicons name="create" size={13} color={INK} />
              <Text style={styles.chipText} numberOfLines={1}>
                {setByLabel}
              </Text>
            </View>
          ) : null}
        </View>
      </Animated.View>

      <View style={styles.actions}>
        <TouchableOpacity style={styles.primary} onPress={openTarget} activeOpacity={0.85}>
          <Text style={styles.primaryText}>
            {taskId ? 'Open task' : groupId ? 'Open group' : 'See reminders'}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.secondary} onPress={navigation.goBack} activeOpacity={0.85}>
          <Text style={styles.secondaryText}>Done</Text>
        </TouchableOpacity>
      </View>
    </LinearGradient>
  );
};

const styles = StyleSheet.create({
  fill: { flex: 1, paddingHorizontal: spacing.lg },
  close: { position: 'absolute', right: spacing.lg, zIndex: 2 },
  hero: { height: 230, alignItems: 'center', justifyContent: 'center', marginTop: spacing.lg },
  ring: {
    position: 'absolute',
    width: 120,
    height: 120,
    borderRadius: 60,
    borderWidth: 3,
    borderColor: '#FFFFFF',
  },
  bell: {
    width: 104,
    height: 104,
    borderRadius: 52,
    backgroundColor: 'rgba(255,255,255,0.9)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    backgroundColor: 'rgba(255,255,255,0.88)',
    borderRadius: radius.lg + 8,
    padding: spacing.lg,
    alignItems: 'center',
  },
  time: { color: INK, fontSize: 44, fontWeight: '800', letterSpacing: -1 },
  day: { color: 'rgba(4,18,28,0.65)', fontSize: 14, fontWeight: '600', marginBottom: spacing.md },
  title: { color: INK, fontSize: 24, fontWeight: '800', textAlign: 'center' },
  notes: { color: 'rgba(4,18,28,0.75)', fontSize: 15, textAlign: 'center', marginTop: spacing.sm },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: spacing.md,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(4,18,28,0.08)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    maxWidth: 220,
  },
  chipText: { color: INK, fontSize: 13, fontWeight: '700' },
  actions: { marginTop: 'auto', gap: spacing.sm },
  primary: {
    backgroundColor: INK,
    borderRadius: 999,
    paddingVertical: 16,
    alignItems: 'center',
  },
  primaryText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  secondary: {
    backgroundColor: 'rgba(255,255,255,0.6)',
    borderRadius: 999,
    paddingVertical: 16,
    alignItems: 'center',
  },
  secondaryText: { color: INK, fontSize: 16, fontWeight: '800' },
});

export default ReminderAlertScreen;
