import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  Modal,
  Pressable,
  StyleSheet,
  Animated,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import TaskEditSheet from '../components/TaskEditSheet';
import SheetHandle from '../components/SheetHandle';
import useSheetDrag from '../hooks/useSheetDrag';
import DarkScreen, { TOP_ONLY } from '../components/DarkScreen';
import AppAlert from '../components/AppAlert';
import { AddPill, Card, SectionLabel, TaskRow, tasksLook } from '../components/tasksUi';
import { useAuth } from '../context/AuthContext';
import { fetchGroups } from '../api/groups.api';
import { fetchTasks, fetchMyDay, updateTask } from '../api/tasks.api';
import { afterTaskStatus } from '../utils/taskEffects';
import { clock, onTimerChange, readTimer, timeLeft } from '../utils/taskTimer';
import { groupTypeMeta } from '../utils/groupTypes';
import { formatTime, usd } from '../utils/format';
import { spacing, useStyles, useTheme } from '../theme';

/**
 * My Day: every task from every group the person is in, on one screen, as
 * "My Day" in the Tasks concept. Today comes from the server in one call
 * (GET /tasks/my-day: what is due today or overdue, and mine or nobody's).
 * What was ticked today and what is coming up are read group by group, and
 * stand in for Today on a server from before my-day existed.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

const greeting = () => {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
};

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// The second half of a row's quieter line: "⏰ 2:30 PM", "due in 3 days".
const whenLabel = (task) => {
  if (!task.dueAt) return null;
  const due = new Date(task.dueAt).getTime();
  const today0 = startOfToday();
  const days = Math.floor((due - today0) / DAY_MS);
  const bell = task.alert?.kind === 'reminder' ? '⏰ ' : '';
  if (days < 0) return `overdue by ${plural(-days, 'day')}`;
  if (days === 0) return `${bell}${formatTime(task.dueAt)}`;
  if (days === 1) return `${bell}tomorrow, ${formatTime(task.dueAt)}`;
  return `due in ${days} days`;
};

const MyTasksScreen = ({ navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const look = tasksLook(theme);
  const { user } = useAuth();
  const firstName = (user?.name || '').split(' ')[0];

  const [groups, setGroups] = useState([]);
  const [tasks, setTasks] = useState(null);
  // Today, as the server sees it. Null until it answers, or when it cannot.
  const [day, setDay] = useState(null);
  const [timer, setTimer] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [refreshing, setRefreshing] = useState(false);
  const [picking, setPicking] = useState(false);
  const pickerDrag = useSheetDrag({ visible: picking, onClose: () => setPicking(false) });
  // The task tapped, open in the task sheet.
  const [editing, setEditing] = useState(null);

  const load = useCallback(async () => {
    fetchMyDay()
      .then((result) => setDay(Array.isArray(result) ? result : Array.isArray(result?.tasks) ? result.tasks : null))
      .catch(() => setDay(null));
    try {
      const list = await fetchGroups();
      setGroups(list);
      // One group failing (left it, offline blip) should not empty the screen.
      const perGroup = await Promise.all(
        list.map((group) =>
          fetchTasks(group._id)
            .then((items) => items.map((t) => ({ ...t, group })))
            .catch(() => [])
        )
      );
      setTasks(perGroup.flat());
    } catch (err) {
      setTasks((prev) => prev ?? []);
      AppAlert.alert('Could not load tasks', err.message);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
      let active = true;
      readTimer().then((value) => active && setTimer(value));
      const off = onTimerChange((value) => active && setTimer(value));
      return () => {
        active = false;
        off();
      };
    }, [load])
  );

  // The running timer's card counts down.
  useEffect(() => {
    if (!timer?.endsAt) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [timer?.endsAt]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const buckets = useMemo(() => {
    const all = tasks ?? [];
    const today0 = startOfToday();
    const tomorrow0 = today0 + DAY_MS;
    const due = (t) => (t.dueAt ? new Date(t.dueAt).getTime() : null);
    const byDue = (a, b) => (due(a) ?? Infinity) - (due(b) ?? Infinity);
    const open = all.filter((t) => t.status !== 'done');
    const mine = day ? day.filter((t) => t.status !== 'done') : open;
    // Overdue first, then today in the order things are due.
    const today = mine.filter((t) => due(t) !== null && due(t) < tomorrow0).sort(byDue);
    const upcoming = open.filter((t) => due(t) !== null && due(t) >= tomorrow0).sort(byDue);
    const doneAt = (t) => new Date(t.completedAt ?? t.updatedAt ?? 0).getTime();
    const doneToday = all.filter((t) => t.status === 'done' && doneAt(t) >= today0).sort((a, b) => doneAt(b) - doneAt(a));
    return { today, upcoming, doneToday };
  }, [tasks, day]);

  const groupsToday = new Set(buckets.today.map((t) => String(t.group?._id ?? t.group))).size;

  const toggle = async (task) => {
    const nextStatus = task.status === 'done' ? 'open' : 'done';
    const stamp = nextStatus === 'done' ? new Date().toISOString() : null;
    const set = (status, completedAt) => (prev) =>
      prev && prev.map((t) => (t._id === task._id ? { ...t, status, completedAt } : t));
    setTasks(set(nextStatus, stamp));
    setDay(set(nextStatus, stamp));
    try {
      await updateTask(task._id, { status: nextStatus });
      afterTaskStatus(task, nextStatus);
    } catch (err) {
      setTasks(set(task.status, task.completedAt));
      setDay(set(task.status, task.completedAt));
      AppAlert.alert('Could not update task', err.message);
    }
  };

  const openGroupTasks = (group) => {
    setPicking(false);
    navigation.navigate('GroupChat', {
      groupId: group._id,
      name: group.name,
      groupType: group.groupType,
      initialTab: 'tasks',
    });
  };

  // "💼 Marketing Team · ⏰ 2:30 PM"
  const subtitleOf = (task) => {
    const group = task.group ?? {};
    const parts = [`${groupTypeMeta(group.groupType).emoji}  ${group.name ?? 'Group'}`];
    if (task.amount != null) parts.push(usd(task.amount));
    if (task.status !== 'done') {
      const when = whenLabel(task);
      if (when) parts.push(when);
    }
    return parts.join(' · ');
  };

  const block = (items) => (
    <Card style={styles.card}>
      {items.map((task, index) => (
        <TaskRow
          key={task._id}
          title={task.title}
          subtitle={subtitleOf(task)}
          done={task.status === 'done'}
          last={index === items.length - 1}
          onToggle={() => toggle(task)}
          onPress={() => setEditing(task)}
        />
      ))}
    </Card>
  );

  const loadingFirst = tasks === null && day === null;
  const sub = loadingFirst
    ? 'Gathering your tasks...'
    : buckets.today.length
      ? `${plural(buckets.today.length, 'thing')} today across ${plural(groupsToday, 'group')}`
      : 'Nothing due today. Enjoy it.';

  return (
    <DarkScreen edges={TOP_ONLY}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.textMuted} />}
      >
        <Text style={styles.heading}>
          {greeting()}
          {firstName ? `, ${firstName}` : ''}
        </Text>
        <Text style={styles.sub}>{sub}</Text>

        {timer ? (
          <TouchableOpacity
            style={styles.timer}
            activeOpacity={0.85}
            onPress={() => navigation.navigate('Timer', { taskId: timer.taskId })}
            accessibilityRole="button"
            accessibilityLabel={`Timer on ${timer.title}. Open it`}
          >
            <Text style={styles.timerEmoji}>{'⏱️'}</Text>
            <Text style={styles.timerTitle} numberOfLines={1}>
              {timer.title} {'·'} {timer.endsAt ? `${clock(timeLeft(timer, now))} left` : 'paused'}
            </Text>
            <Text style={styles.timerOpen}>Open</Text>
          </TouchableOpacity>
        ) : null}

        {loadingFirst ? (
          <View style={styles.center}>
            <ActivityIndicator color={look.green} />
          </View>
        ) : (
          <>
            <SectionLabel title="Today" />
            {buckets.today.length ? (
              block(buckets.today)
            ) : (
              <Card style={styles.card}>
                <Text style={styles.empty}>
                  {tasks?.length
                    ? 'Nothing left for today.'
                    : 'Groceries, rent, packing lists, work: tasks from every group show up here.'}
                </Text>
              </Card>
            )}

            <SectionLabel title={`Done today · ${buckets.doneToday.length}`} />
            {buckets.doneToday.length ? block(buckets.doneToday) : null}

            {buckets.upcoming.length ? (
              <>
                <SectionLabel title={`Coming up · ${buckets.upcoming.length}`} />
                {block(buckets.upcoming)}
              </>
            ) : null}
          </>
        )}
      </ScrollView>

      <AddPill
        label="Task"
        style={styles.fab}
        onPress={() => (groups.length ? setPicking(true) : navigation.navigate('GroupAction'))}
      />

      <TaskEditSheet
        task={editing}
        navigation={navigation}
        onClose={() => setEditing(null)}
        onSaved={load}
        onDeleted={load}
      />

      {/* Every task belongs to a group, so adding one starts with which. */}
      <Modal visible={picking} transparent animationType="slide" onRequestClose={() => setPicking(false)}>
        <View style={styles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setPicking(false)} />
          <Animated.View style={[styles.sheet, pickerDrag.sheetStyle]}>
            <SheetHandle drag={pickerDrag} grabberStyle={styles.handle}>
              <Text style={styles.sheetTitle}>Add a task to...</Text>
            </SheetHandle>
            <ScrollView style={styles.sheetList}>
              {groups.map((group) => (
                <TouchableOpacity key={group._id} style={styles.pickRow} activeOpacity={0.8} onPress={() => openGroupTasks(group)}>
                  <View style={styles.pickIcon}>
                    <Text style={styles.pickEmoji}>{groupTypeMeta(group.groupType).emoji}</Text>
                  </View>
                  <Text style={styles.pickName} numberOfLines={1}>
                    {group.name}
                  </Text>
                  <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                </TouchableOpacity>
              ))}
            </ScrollView>
          </Animated.View>
        </View>
      </Modal>
    </DarkScreen>
  );
};

const makeStyles = (theme) => {
  const look = tasksLook(theme);
  return StyleSheet.create({
    content: { paddingHorizontal: 20, paddingTop: spacing.md, paddingBottom: 130 },
    heading: { color: theme.text, fontSize: 30, lineHeight: 36, fontWeight: '800', letterSpacing: -0.5 },
    sub: { color: theme.textMuted, fontSize: 16, marginTop: 6 },

    timer: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      marginTop: 18,
      paddingHorizontal: 16,
      height: 58,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: theme.isDark ? '#1B5A48' : look.greenBorder,
      backgroundColor: look.greenTint,
    },
    timerEmoji: { fontSize: 18 },
    timerTitle: { flex: 1, color: theme.text, fontSize: 16, fontWeight: '800' },
    timerOpen: { color: look.green, fontSize: 15, fontWeight: '800' },

    center: { paddingVertical: 60, alignItems: 'center' },
    card: { paddingVertical: 6, marginTop: 4 },
    empty: { color: theme.textMuted, fontSize: 14, lineHeight: 21, textAlign: 'center', paddingVertical: 22 },

    fab: { position: 'absolute', right: 20, bottom: spacing.lg },

    backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' },
    sheet: {
      backgroundColor: theme.card,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingHorizontal: spacing.lg,
      paddingBottom: spacing.xl,
      maxHeight: '70%',
    },
    handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: theme.border, marginVertical: spacing.sm },
    sheetTitle: { color: theme.text, fontSize: 18, fontWeight: '800', marginBottom: spacing.md },
    sheetList: { flexGrow: 0 },
    pickRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingVertical: spacing.sm + 2,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.border,
    },
    pickIcon: {
      width: 36,
      height: 36,
      borderRadius: 11,
      backgroundColor: theme.overlay,
      alignItems: 'center',
      justifyContent: 'center',
    },
    pickEmoji: { fontSize: 16 },
    pickName: { flex: 1, color: theme.text, fontSize: 15, fontWeight: '600' },
  });
};

export default MyTasksScreen;
