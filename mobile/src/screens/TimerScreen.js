import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import DarkScreen from '../components/DarkScreen';
import GradientButton from '../components/GradientButton';
import AppAlert from '../components/AppAlert';
import { updateTask } from '../api/tasks.api';
import { useAuth } from '../context/AuthContext';
import { clock, onTimerChange, pauseTimer, readTimer, resumeTimer, stopTimer, timeLeft } from '../utils/taskTimer';
import { radius, spacing, useStyles, useTheme } from '../theme';

const SIZE = 250;
const STROKE = 12;
const RADIUS = (SIZE - STROKE) / 2;
const AROUND = 2 * Math.PI * RADIUS;

const firstName = (name) => String(name ?? '').trim().split(/\s+/)[0] || 'you';

/**
 * The focus timer, full screen: a ring that empties, the task it is for, and
 * Pause / Mark done. The timer itself lives in taskTimer.js, so leaving this
 * screen (or the app) does not stop it.
 */
const TimerScreen = ({ navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const { user } = useAuth();
  const [timer, setTimer] = useState(undefined); // undefined: not read yet
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      readTimer().then((value) => active && setTimer(value));
      const off = onTimerChange((value) => active && setTimer(value));
      return () => {
        active = false;
        off();
      };
    }, [])
  );

  // One tick a second while it runs.
  useEffect(() => {
    if (!timer?.endsAt) return undefined;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [timer?.endsAt]);

  const left = timeLeft(timer, now);
  const finished = Boolean(timer?.endsAt) && left <= 0;

  // Ran out while this screen was open: the alarm rings by itself; here the
  // timer is put away so the group stops seeing it as being worked on.
  useEffect(() => {
    if (finished) stopTimer();
  }, [finished]);

  const markDone = async () => {
    if (!timer) return;
    setBusy(true);
    try {
      await updateTask(timer.taskId, { status: 'done' });
      await stopTimer({ tell: false });
      navigation.goBack();
    } catch (err) {
      AppAlert.alert('Could not mark it done', err.message);
    } finally {
      setBusy(false);
    }
  };

  const stop = () => {
    AppAlert.alert('Stop the timer?', 'The task stays open.', [
      { text: 'Keep going', style: 'cancel' },
      {
        text: 'Stop',
        style: 'destructive',
        onPress: async () => {
          await stopTimer();
          navigation.goBack();
        },
      },
    ]);
  };

  const header = (
    <View style={styles.header}>
      <TouchableOpacity style={styles.back} onPress={navigation.goBack} activeOpacity={0.7} accessibilityLabel="Back">
        <Ionicons name="chevron-down" size={20} color={theme.text} />
      </TouchableOpacity>
      <Text style={styles.headerTitle}>Focus timer</Text>
      <View style={styles.back} />
    </View>
  );

  if (timer === undefined) return <DarkScreen>{header}</DarkScreen>;

  if (!timer) {
    return (
      <DarkScreen>
        {header}
        <View style={styles.center}>
          <Ionicons name="checkmark-circle" size={56} color={theme.accentGreen} />
          <Text style={styles.doneTitle}>Time&apos;s up</Text>
          <Text style={styles.doneText}>No timer is running. Start one from a task.</Text>
        </View>
        <View style={styles.footer}>
          <GradientButton title="Back" onPress={navigation.goBack} />
        </View>
      </DarkScreen>
    );
  }

  const paused = !timer.endsAt;
  const total = timer.minutes * 60 * 1000;
  const share = Math.min(1, Math.max(0, left / total));

  return (
    <DarkScreen>
      {header}
      <View style={styles.center}>
        <View style={styles.ring}>
          <Svg width={SIZE} height={SIZE}>
            <Circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} stroke={theme.overlayStrong} strokeWidth={STROKE} fill="none" />
            <Circle
              cx={SIZE / 2}
              cy={SIZE / 2}
              r={RADIUS}
              stroke={theme.accentGreen}
              strokeWidth={STROKE}
              strokeLinecap="round"
              fill="none"
              strokeDasharray={`${AROUND} ${AROUND}`}
              strokeDashoffset={AROUND * (1 - share)}
              transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
            />
          </Svg>
          <View style={styles.ringInside}>
            <Text style={styles.time} accessibilityLabel={`${Math.ceil(left / 60000)} minutes left`}>
              {clock(left)}
            </Text>
            <Text style={styles.timeNote}>{paused ? 'Paused' : `of ${timer.minutes} min`}</Text>
          </View>
        </View>

        <Text style={styles.taskTitle} numberOfLines={2}>
          {timer.title}
        </Text>
        {timer.groupName ? <Text style={styles.groupName}>{timer.groupName}</Text> : null}
        {!paused ? (
          <View style={styles.seen}>
            <Ionicons name="people-outline" size={14} color={theme.accentGreen} />
            <Text style={styles.seenText}>The team sees {firstName(user?.name)} is working on this</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.footer}>
        <View style={styles.actions}>
          <TouchableOpacity
            style={styles.secondary}
            activeOpacity={0.8}
            onPress={paused ? resumeTimer : pauseTimer}
            accessibilityRole="button"
          >
            <Ionicons name={paused ? 'play' : 'pause'} size={16} color={theme.text} />
            <Text style={styles.secondaryText}>{paused ? 'Resume' : 'Pause'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondary} activeOpacity={0.8} onPress={stop} accessibilityRole="button">
            <Ionicons name="stop" size={16} color={theme.text} />
            <Text style={styles.secondaryText}>Stop</Text>
          </TouchableOpacity>
        </View>
        <GradientButton title="✓ Mark done" onPress={markDone} loading={busy} />
      </View>
    </DarkScreen>
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    back: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headerTitle: { color: theme.text, fontSize: 16, fontWeight: '700' },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.lg },
    ring: { width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' },
    ringInside: { position: 'absolute', alignItems: 'center' },
    time: { color: theme.text, fontSize: 52, fontWeight: '800', fontVariant: ['tabular-nums'] },
    timeNote: { color: theme.textMuted, fontSize: 13, fontWeight: '600', marginTop: 2 },
    taskTitle: {
      color: theme.text,
      fontSize: 20,
      fontWeight: '800',
      textAlign: 'center',
      marginTop: spacing.xl,
    },
    groupName: { color: theme.textMuted, fontSize: 13, fontWeight: '600', marginTop: 6 },
    seen: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: spacing.lg,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: `${theme.accentGreen}14`,
    },
    seenText: { color: theme.text, fontSize: 12, fontWeight: '600' },
    doneTitle: { color: theme.text, fontSize: 22, fontWeight: '800', marginTop: spacing.md },
    doneText: { color: theme.textMuted, fontSize: 13, marginTop: 6, textAlign: 'center' },
    footer: { paddingHorizontal: spacing.md, paddingBottom: spacing.md, gap: spacing.sm },
    actions: { flexDirection: 'row', gap: spacing.sm },
    secondary: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      height: 50,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
    },
    secondaryText: { color: theme.text, fontSize: 15, fontWeight: '700' },
  });

export default TimerScreen;
