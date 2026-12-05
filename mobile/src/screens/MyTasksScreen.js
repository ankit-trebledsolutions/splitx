import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator, RefreshControl, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import TaskEditSheet from '../components/TaskEditSheet';
import NewTaskSheet from '../components/NewTaskSheet';
import WhoIsThisForSheet from '../components/WhoIsThisForSheet';
import { ensureAlarmPermissions } from '../components/AlarmPermissionSheet';
import DarkScreen, { TOP_ONLY } from '../components/DarkScreen';
import AppAlert from '../components/AppAlert';
import { AddPill, Card, SectionLabel, SegmentedTabs, TaskRow, tasksLook } from '../components/tasksUi';
import { EmojiButton, KindPill } from '../components/spendingUi';
import { fetchGroups } from '../api/groups.api';
import { createPersonalTask, fetchMyDay, fetchMyTasks, fetchTasks, updateTaskWithNext } from '../api/tasks.api';
import { createReminder } from '../api/reminders.api';
import { afterTaskStatus, linkReminder } from '../utils/taskEffects';
import { syncReminderAlarms } from '../utils/reminderAlarms';
import { clock, onTimerChange, readTimer, timeLeft } from '../utils/taskTimer';
import { listMeta } from '../utils/taskLists';
import { formatTime, rupees } from '../utils/format';
import { spacing, useStyles, useTheme } from '../theme';

/**
 * My Day (the Tasks tab, Just me module design screens 10 and 14): every
 * task from every group the person is in and their own tasks, on one screen.
 * Today comes from the server in one call (GET /tasks/my-day: what is due
 * today or overdue, mine or nobody's, own tasks included); Upcoming and Done
 * are read group by group plus GET /tasks/mine. The filter shows only their
 * own tasks or only the groups'. Someone with no group and no task yet sees
 * a way to start their own list (screen 14); making a group is a tap away.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'mine', label: 'Just me', emoji: '\u{1F64B}' },
  { key: 'groups', label: 'Groups', emoji: '\u{1F465}' },
];

// Screen 14's "Quick add": each opens the New task sheet with the title filled in.
const QUICK_ADD = [
  { emoji: '\u{1F48A}', title: 'Take medicine' },
  { emoji: '\u{1F4B3}', title: 'Pay a bill' },
  { emoji: '\u{1F3CB}️', title: 'Workout' },
  { emoji: '\u{1F4DE}', title: 'Call someone' },
  { emoji: '\u{1F6D2}', title: 'Buy something' },
];

const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

// "Friday, 5 December"
const todayLine = () => {
  const d = new Date();
  return `${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
};

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const idOf = (value) => String(value?._id ?? value ?? '');

// When an open task is due: "⏰ 10:00 AM", "⏰ Tomorrow, 9:00 AM", "Sat 10:00 AM", "12 Dec".
// A timer task due today shows its timer instead.
const whenLabel = (task) => {
  if (!task.dueAt) return null;
  const date = new Date(task.dueAt);
  const days = Math.floor((date.getTime() - startOfToday()) / DAY_MS);
  const bell = task.alert?.kind === 'reminder' ? '⏰ ' : '';
  if (days < 0) return `overdue by ${plural(-days, 'day')}`;
  if (days === 0) return task.alert?.kind === 'timer' ? null : `${bell}${formatTime(date)}`;
  if (days === 1) return `${bell}Tomorrow, ${formatTime(date)}`;
  if (days < 7) return `${bell}${WEEKDAYS[date.getDay()].slice(0, 3)} ${formatTime(date)}`;
  return `${bell}${date.getDate()} ${MONTHS[date.getMonth()].slice(0, 3)}`;
};

// The quieter line under a task: "⏰ 10:00 AM · ₹12,400", "⏱ 45 min timer",
// "Groceries" (a group task with nothing else to say), "Done 9:10 AM".
const lineOf = (task) => {
  if (task.status === 'done') return task.completedAt ? `Done ${formatTime(task.completedAt)}` : 'Done';
  const parts = [];
  const when = whenLabel(task);
  if (when) parts.push(when);
  if (task.alert?.kind === 'timer' && task.alert.minutes) parts.push(`⏱ ${task.alert.minutes} min timer`);
  if (task.amount != null) parts.push(rupees(task.amount));
  if (!parts.length && task.group) parts.push(listMeta(task.list || 'todo').label);
  return parts.join(' · ');
};

const MyTasksScreen = ({ navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const look = tasksLook(theme);

  const [groups, setGroups] = useState([]);
  // Group tasks and own tasks (open ones, and those done today), together.
  const [tasks, setTasks] = useState(null);
  // Today, as the server sees it. Null until it answers, or when it cannot.
  const [day, setDay] = useState(null);
  const [failed, setFailed] = useState(false);
  const [timer, setTimer] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState('today');
  const [filter, setFilter] = useState('all');
  // "+ Task": the Who is this for? sheet, then the New task sheet for Just me.
  const [picking, setPicking] = useState(false);
  // { title } to fill in (a Quick add chip), {} for an empty sheet, or null.
  const [adding, setAdding] = useState(null);
  // The task tapped, open in the task sheet.
  const [editing, setEditing] = useState(null);

  const load = useCallback(async () => {
    fetchMyDay()
      .then((result) => setDay(Array.isArray(result) ? result : Array.isArray(result?.tasks) ? result.tasks : null))
      .catch(() => setDay(null));
    const since = new Date(startOfToday()).toISOString();
    // A server from before own tasks has no /tasks/mine: then there are none.
    const own = Promise.all([
      fetchMyTasks({ status: 'open' }).catch(() => ({ tasks: [] })),
      fetchMyTasks({ status: 'done', from: since }).catch(() => ({ tasks: [] })),
    ]).then(([open, done]) => [...open.tasks, ...done.tasks].map((t) => ({ ...t, group: null })));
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
      setTasks([...perGroup.flat(), ...(await own)]);
      setFailed(false);
    } catch (err) {
      setFailed(true);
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
    const keep = (t) => (filter === 'all' ? true : filter === 'mine' ? !t.group : Boolean(t.group));
    const all = (tasks ?? []).filter(keep);
    const today0 = startOfToday();
    const tomorrow0 = today0 + DAY_MS;
    const due = (t) => (t.dueAt ? new Date(t.dueAt).getTime() : null);
    const byDue = (a, b) => (due(a) ?? Infinity) - (due(b) ?? Infinity);
    const doneAt = (t) => new Date(t.completedAt ?? t.updatedAt ?? 0).getTime();
    const byDone = (a, b) => doneAt(a) - doneAt(b);
    const isDone = (t) => t.status === 'done';

    // Today: what is due today or overdue, then what was ticked of it today.
    // An own task with no date has nowhere else to be, so it is here too.
    const dated = day
      ? day.filter(keep)
      : all.filter((t) => due(t) !== null && due(t) < tomorrow0 && (!isDone(t) || due(t) >= today0));
    const undated = all.filter((t) => !t.group && due(t) === null && (!isDone(t) || doneAt(t) >= today0));
    const seen = new Set();
    const todayAll = [...dated, ...undated].filter((t) => {
      const key = idOf(t);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const today = [...todayAll.filter((t) => !isDone(t)).sort(byDue), ...todayAll.filter(isDone).sort(byDone)];
    const upcoming = all.filter((t) => !isDone(t) && due(t) !== null && due(t) >= tomorrow0).sort(byDue);
    const done = all.filter((t) => isDone(t) && doneAt(t) >= today0).sort((a, b) => doneAt(b) - doneAt(a));
    return { today, upcoming, done };
  }, [tasks, day, filter]);

  const toggle = async (task) => {
    const nextStatus = task.status === 'done' ? 'open' : 'done';
    const stamp = nextStatus === 'done' ? new Date().toISOString() : null;
    const set = (status, completedAt) => (prev) =>
      prev && prev.map((t) => (t._id === task._id ? { ...t, status, completedAt } : t));
    setTasks(set(nextStatus, stamp));
    setDay(set(nextStatus, stamp));
    try {
      const { next } = await updateTaskWithNext(task._id, { status: nextStatus });
      afterTaskStatus(task, nextStatus);
      // A repeating task came back as its next one: read the lists again.
      if (next) {
        load();
        syncReminderAlarms();
      }
    } catch (err) {
      setTasks(set(task.status, task.completedAt));
      setDay(set(task.status, task.completedAt));
      AppAlert.alert('Could not update task', err.message);
    }
  };

  // "+ Task": with no group, straight to a task of their own.
  const startAdding = () => (groups.length ? setPicking(true) : setAdding({}));

  // A group was picked: its Tasks tab with the New task sheet open, as before.
  const openGroupTasks = (group) => {
    setPicking(false);
    navigation.navigate('GroupChat', {
      groupId: group._id,
      name: group.name,
      groupType: group.groupType,
      initialTab: 'tasks',
      newTask: true,
    });
  };

  // The New task sheet in Just me mode: a task in no group, and its alarm.
  const createOwnTask = async (payload, ensure = { kind: 'none' }) => {
    const { assignees, source, ...fields } = payload;
    try {
      let task = await createPersonalTask({
        ...fields,
        ...(ensure.kind === 'timer' ? { alert: { kind: 'timer', minutes: ensure.minutes } } : {}),
      });
      task = { ...task, group: null };
      setAdding(null);
      setTasks((prev) => [...(prev ?? []), task]);
      if (ensure.kind === 'reminder' && task.dueAt) {
        // The task is saved either way: a reminder that fails is said so, and
        // can be set again from the task.
        try {
          const reminder = await createReminder(null, {
            task: task._id,
            title: task.title,
            remindAt: task.dueAt,
            icon: 'alarm-outline',
            ...(ensure.earlyMinutes ? { earlyMinutes: ensure.earlyMinutes } : {}),
          });
          await linkReminder(task, reminder._id);
          syncReminderAlarms();
          ensureAlarmPermissions().then((allowed) => allowed && syncReminderAlarms());
        } catch (err) {
          AppAlert.alert('Task saved, but the reminder was not set', err.message);
        }
      }
      load();
    } catch (err) {
      AppAlert.alert('Could not save task', err.message);
    }
  };

  const block = (items) => (
    <Card style={styles.card}>
      {items.map((task, index) => (
        <TaskRow
          key={task._id}
          round
          title={task.title}
          subtitle={lineOf(task)}
          done={task.status === 'done'}
          last={index === items.length - 1}
          onToggle={() => toggle(task)}
          onPress={() => setEditing(task)}
          right={task.group ? <KindPill group={task.group} /> : <KindPill label="Personal" emoji={'\u{1F64B}'} />}
        />
      ))}
    </Card>
  );

  const loadingFirst = tasks === null && day === null;
  // Screen 14: no group, no task of their own, nothing running.
  const starter = !loadingFirst && !failed && tasks !== null && !groups.length && !tasks.length && !timer;

  const tabs = [
    { key: 'today', label: `Today ${buckets.today.length}` },
    { key: 'upcoming', label: `Upcoming ${buckets.upcoming.length}` },
    { key: 'done', label: `Done ${buckets.done.length}` },
  ];
  const shown = buckets[tab];
  const emptyText = {
    today: tasks?.length ? 'Nothing left for today.' : 'Your own tasks and every group’s show up here.',
    upcoming: 'Nothing coming up.',
    done: 'Nothing done yet today.',
  }[tab];

  return (
    <DarkScreen edges={TOP_ONLY}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.textMuted} />}
      >
        <View style={styles.header}>
          <View style={styles.headerText}>
            <Text style={styles.heading}>My Day</Text>
            <Text style={styles.date}>{todayLine()}</Text>
          </View>
          {starter ? null : (
            <EmojiButton emoji={'⏰'} label="Reminders" onPress={() => navigation.navigate('Reminders')} />
          )}
        </View>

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
        ) : starter ? (
          <>
            <Card style={styles.welcome}>
              <Text style={styles.welcomeEmoji}>{'\u{1F64B}'}</Text>
              <Text style={styles.welcomeTitle}>Start with your own list</Text>
              <Text style={styles.welcomeText}>Tasks and reminders just for you. Make a group later to share them.</Text>
            </Card>

            <SectionLabel title="Quick add" style={styles.quickLabel} />
            <View style={styles.chips}>
              {QUICK_ADD.map((item) => (
                <TouchableOpacity
                  key={item.title}
                  style={styles.chip}
                  activeOpacity={0.8}
                  onPress={() => setAdding({ title: item.title })}
                  accessibilityRole="button"
                  accessibilityLabel={`Add ${item.title}`}
                >
                  <Text style={styles.chipText}>{`${item.emoji} ${item.title}`}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <TouchableOpacity style={styles.action} activeOpacity={0.85} onPress={() => setAdding({})} accessibilityRole="button">
              <View style={styles.actionIcon}>
                <Ionicons name="add" size={24} color={theme.text} />
              </View>
              <View style={styles.actionBody}>
                <Text style={styles.actionTitle}>Add my first task</Text>
                <Text style={styles.actionSub}>Rings like an alarm if you want</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.action}
              activeOpacity={0.85}
              onPress={() => navigation.navigate('GroupAction')}
              accessibilityRole="button"
            >
              <View style={styles.actionIcon}>
                <Text style={styles.actionEmoji}>{'\u{1F465}'}</Text>
              </View>
              <View style={styles.actionBody}>
                <Text style={styles.actionTitle}>Make a group</Text>
                <Text style={styles.actionSub}>Flat, trip, work, family</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
            </TouchableOpacity>
          </>
        ) : (
          <>
            <SegmentedTabs items={tabs} value={tab} onChange={setTab} style={styles.tabs} />
            <SegmentedTabs items={FILTERS} value={filter} onChange={setFilter} style={styles.filter} />
            {shown.length ? (
              block(shown)
            ) : (
              <Card style={styles.card}>
                <Text style={styles.empty}>
                  {failed && !tasks?.length ? 'Could not load your tasks. Pull down to try again.' : emptyText}
                </Text>
              </Card>
            )}
          </>
        )}
      </ScrollView>

      {starter ? null : <AddPill label="Task" style={styles.fab} onPress={startAdding} />}

      <TaskEditSheet
        task={editing}
        navigation={navigation}
        onClose={() => setEditing(null)}
        onSaved={load}
        onDeleted={load}
      />

      <WhoIsThisForSheet
        visible={picking}
        kind="task"
        groups={groups}
        onClose={() => setPicking(false)}
        onJustMe={() => {
          setPicking(false);
          setAdding({});
        }}
        onGroup={openGroupTasks}
      />

      <NewTaskSheet
        personal
        visible={Boolean(adding)}
        suggestion={adding?.title ? { title: adding.title } : null}
        onClose={() => setAdding(null)}
        onSubmit={createOwnTask}
      />
    </DarkScreen>
  );
};

const makeStyles = (theme) => {
  const look = tasksLook(theme);
  return StyleSheet.create({
    content: { paddingHorizontal: 20, paddingTop: spacing.md, paddingBottom: 130 },
    header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    headerText: { flex: 1 },
    heading: { color: theme.text, fontSize: 30, lineHeight: 36, fontWeight: '800', letterSpacing: -0.5 },
    date: { color: theme.textMuted, fontSize: 15, fontWeight: '600', marginTop: 2 },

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

    tabs: { marginTop: 18 },
    filter: { marginTop: 10 },
    center: { paddingVertical: 60, alignItems: 'center' },
    card: { paddingVertical: 6, marginTop: 14 },
    empty: { color: theme.textMuted, fontSize: 14, lineHeight: 21, textAlign: 'center', paddingVertical: 22 },

    welcome: { marginTop: 18, alignItems: 'center', paddingVertical: 28, paddingHorizontal: 22 },
    welcomeEmoji: { fontSize: 48 },
    welcomeTitle: { color: theme.text, fontSize: 22, fontWeight: '800', marginTop: 12, textAlign: 'center' },
    welcomeText: { color: theme.textMuted, fontSize: 16, lineHeight: 23, marginTop: 8, textAlign: 'center' },
    quickLabel: { marginTop: 22 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
    chip: {
      height: 44,
      borderRadius: 22,
      paddingHorizontal: 16,
      justifyContent: 'center',
      backgroundColor: look.card,
      borderWidth: 1,
      borderColor: look.cardBorder,
    },
    chipText: { color: theme.text, fontSize: 15, fontWeight: '700' },
    action: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      marginTop: 14,
      padding: 16,
      borderRadius: 20,
      backgroundColor: look.card,
      borderWidth: 1,
      borderColor: look.cardBorder,
    },
    actionIcon: {
      width: 44,
      height: 44,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.overlay,
    },
    actionEmoji: { fontSize: 20 },
    actionBody: { flex: 1 },
    actionTitle: { color: theme.text, fontSize: 17, fontWeight: '700' },
    actionSub: { color: theme.textMuted, fontSize: 14, marginTop: 3 },

    fab: { position: 'absolute', right: 20, bottom: spacing.lg },
  });
};

export default MyTasksScreen;
