import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import Svg, { Circle, Defs, LinearGradient as SvgGradient, Stop } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import DarkScreen from '../components/DarkScreen';
import GradientButton from '../components/GradientButton';
import AppAlert from '../components/AppAlert';
import { tasksLook } from '../components/tasksUi';
import { updateTask } from '../api/tasks.api';
import { afterTaskStatus } from '../utils/taskEffects';
import { useAuth } from '../context/AuthContext';
import {
  clock,
  onTimerChange,
  pauseTimer,
  readTimer,
  resumeTimer,
  startTimer,
  stopTimer,
  timeLeft,
} from '../utils/taskTimer';
import { TIMER_PRESETS, minutesLabel } from '../utils/taskLists';
import { spacing, useStyles, useTheme } from '../theme';

const SIZE = 264;
const STROKE = 15;
const RADIUS = (SIZE - STROKE) / 2;
const AROUND = 2 * Math.PI * RADIUS;

const firstName = (name) => String(name ?? '').trim().split(/\s+/)[0] || 'you';

/**
 * The focus timer, full screen, as "Timer running" in the Tasks concept: the
 * task and its group on top, a ring that empties, the lengths to pick from,
 * what the team sees, and Pause / Mark done. The timer itself lives in
 * taskTimer.js, so leaving this screen (or the app) does not stop it.
 */
const TimerScreen = ({ navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const look = tasksLook(theme);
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

  // A tick while it runs.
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
    if (finished) stopTimer({ ringing: true });
  }, [finished]);

  const markDone = async () => {
    if (!timer) return;
    setBusy(true);
    try {
      const updated = await updateTask(timer.taskId, { status: 'done' });
      // Stops the timer (clearing "working on this" for the group) and quiets its reminder.
      await afterTaskStatus({ _id: timer.taskId, ...updated }, 'done');
      await stopTimer();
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

  // Another length: the countdown starts again from it.
  const restart = async (minutes) => {
    if (!timer || minutes === timer.minutes) return;
    try {
      await startTimer(
        { _id: timer.taskId, title: timer.title },
        minutes,
        timer.groupId ? { _id: timer.groupId, name: timer.groupName } : null
      );
    } catch (err) {
      AppAlert.alert('Could not change the timer', err.message);
    }
  };

  const header = (
    <View style={styles.header}>
      <TouchableOpacity style={styles.back} onPress={navigation.goBack} activeOpacity={0.7} accessibilityLabel="Back">
        <Ionicons name="chevron-back" size={20} color={theme.text} />
      </TouchableOpacity>
      <View style={styles.headerBody}>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {timer?.title ?? 'Focus timer'}
        </Text>
        {timer?.groupName ? (
          <Text style={styles.headerSub} numberOfLines={1}>
            {timer.groupName}
          </Text>
        ) : null}
      </View>
    </View>
  );

  if (timer === undefined) return <DarkScreen>{header}</DarkScreen>;

  if (!timer) {
    return (
      <DarkScreen>
        {header}
        <View style={styles.center}>
          <Ionicons name="checkmark-circle" size={56} color={look.green} />
          <Text style={styles.doneTitle}>Time&apos;s up</Text>
          <Text style={styles.doneText}>No timer is running. Start one from a task.</Text>
        </View>
        <View style={styles.footer}>
          <GradientButton pill title="Back" onPress={navigation.goBack} />
        </View>
      </DarkScreen>
    );
  }

  const paused = !timer.endsAt;
  const total = timer.minutes * 60 * 1000;
  const share = Math.min(1, Math.max(0, left / total));
  const lengths = TIMER_PRESETS.includes(timer.minutes) ? TIMER_PRESETS : [timer.minutes, ...TIMER_PRESETS];

  return (
    <DarkScreen>
      {header}
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.ring}>
          <Svg width={SIZE} height={SIZE}>
            <Defs>
              <SvgGradient id="ring" x1="1" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor="#00E5A0" />
                <Stop offset="1" stopColor="#4A8CFF" />
              </SvgGradient>
            </Defs>
            <Circle
              cx={SIZE / 2}
              cy={SIZE / 2}
              r={RADIUS}
              stroke={theme.isDark ? '#1C2028' : '#E3E8EF'}
              strokeWidth={STROKE}
              fill="none"
            />
            <Circle
              cx={SIZE / 2}
              cy={SIZE / 2}
              r={RADIUS}
              stroke="url(#ring)"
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
            <Text style={styles.timeNote}>{paused ? 'Paused' : `of ${minutesLabel(timer.minutes)}`}</Text>
          </View>
        </View>

        <Text style={styles.note}>Rings when it ends, even if your phone is locked.</Text>

        <View style={styles.lengths}>
          {lengths.map((minutes) => {
            const on = minutes === timer.minutes;
            return (
              <TouchableOpacity
                key={minutes}
                style={[styles.length, on && styles.lengthOn]}
                activeOpacity={0.8}
                onPress={() => restart(minutes)}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${minutesLabel(minutes)} timer`}
              >
                <Text style={[styles.lengthText, on && styles.lengthTextOn]}>{minutesLabel(minutes)}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.seen}>
          <Text style={styles.seenEmoji}>{'\u{1F440}'}</Text>
          <Text style={styles.seenText}>
            {paused ? (
              'Paused: the team no longer sees you working on this'
            ) : (
              <>
                The team sees <Text style={styles.seenBold}>{firstName(user?.name)} is working on this</Text>
              </>
            )}
          </Text>
        </View>

        <TouchableOpacity onPress={stop} style={styles.stop} accessibilityRole="button">
          <Text style={styles.stopText}>Stop timer</Text>
        </TouchableOpacity>
      </ScrollView>

      <View style={[styles.footer, styles.actions]}>
        <TouchableOpacity
          style={styles.pause}
          activeOpacity={0.8}
          onPress={paused ? resumeTimer : pauseTimer}
          accessibilityRole="button"
        >
          <Ionicons name={paused ? 'play' : 'pause'} size={16} color={theme.text} />
          <Text style={styles.pauseText}>{paused ? 'Resume' : 'Pause'}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.done} activeOpacity={0.9} onPress={markDone} disabled={busy} accessibilityRole="button">
          <LinearGradient colors={theme.gradient} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.doneInner}>
            {busy ? (
              <ActivityIndicator color="#04121C" />
            ) : (
              <>
                <Ionicons name="checkmark" size={20} color="#04121C" />
                <Text style={styles.doneButtonText}>Mark done</Text>
              </>
            )}
          </LinearGradient>
        </TouchableOpacity>
      </View>
    </DarkScreen>
  );
};

const makeStyles = (theme) => {
  const look = tasksLook(theme);
  return StyleSheet.create({
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      paddingHorizontal: 20,
      paddingTop: spacing.sm,
      minHeight: 52,
    },
    back: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: theme.overlay,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headerBody: { flex: 1 },
    headerTitle: { color: theme.text, fontSize: 20, fontWeight: '800' },
    headerSub: { color: theme.textMuted, fontSize: 14, fontWeight: '600', marginTop: 1 },

    content: { alignItems: 'center', paddingHorizontal: 20, paddingTop: 44, paddingBottom: spacing.lg },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.lg },
    ring: { width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' },
    ringInside: { position: 'absolute', alignItems: 'center' },
    time: { color: theme.text, fontSize: 64, fontWeight: '800', letterSpacing: -2, fontVariant: ['tabular-nums'] },
    timeNote: { color: theme.textMuted, fontSize: 16, marginTop: 2 },
    note: { color: theme.textMuted, fontSize: 15, textAlign: 'center', marginTop: 36 },

    lengths: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 20 },
    length: {
      height: 36,
      borderRadius: 18,
      borderWidth: 1.5,
      borderColor: look.cardBorder,
      backgroundColor: look.card,
      paddingHorizontal: 14,
      justifyContent: 'center',
    },
    lengthOn: { borderColor: look.greenBorder, backgroundColor: look.greenTint },
    lengthText: { color: theme.text, fontSize: 14, fontWeight: '700' },
    lengthTextOn: { color: look.green },

    seen: {
      alignSelf: 'stretch',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      marginTop: 24,
      paddingHorizontal: 16,
      paddingVertical: 18,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: look.cardBorder,
      backgroundColor: look.card,
    },
    seenEmoji: { fontSize: 18 },
    seenText: { flex: 1, color: theme.text, fontSize: 15 },
    seenBold: { fontWeight: '800' },
    stop: { paddingVertical: 14, paddingHorizontal: 16 },
    stopText: { color: theme.textMuted, fontSize: 14, fontWeight: '700' },

    doneTitle: { color: theme.text, fontSize: 22, fontWeight: '800', marginTop: spacing.md },
    doneText: { color: theme.textMuted, fontSize: 13, marginTop: 6, textAlign: 'center' },

    footer: { paddingHorizontal: 20, paddingTop: spacing.sm, paddingBottom: spacing.md },
    actions: { flexDirection: 'row', gap: 12 },
    pause: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      height: 58,
      borderRadius: 30,
      borderWidth: 1,
      borderColor: look.cardBorder,
      backgroundColor: look.card,
    },
    pauseText: { color: theme.text, fontSize: 17, fontWeight: '800' },
    done: { flex: 1, borderRadius: 30 },
    doneInner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      height: 58,
      borderRadius: 30,
    },
    doneButtonText: { color: '#04121C', fontSize: 17, fontWeight: '800' },
  });
};

export default TimerScreen;
