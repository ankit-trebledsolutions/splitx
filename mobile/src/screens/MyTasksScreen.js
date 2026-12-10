import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator, RefreshControl, StyleSheet, Modal, Pressable, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import TaskEditSheet from '../components/TaskEditSheet';
import NewTaskSheet from '../components/NewTaskSheet';
import WhoIsThisForSheet from '../components/WhoIsThisForSheet';
import { ensureAlarmPermissions } from '../components/AlarmPermissionSheet';
import DarkScreen, { TOP_ONLY } from '../components/DarkScreen';
import AppAlert from '../components/AppAlert';
import Svg, { Circle } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import { AddPill, Card, SectionLabel, SegmentedTabs, TickBox, tasksLook } from '../components/tasksUi';
import { groupTypeMeta } from '../utils/groupTypes';
import { EmojiButton, KindPill } from '../components/spendingUi';
import { fetchGroups } from '../api/groups.api';
import { createPersonalTask, fetchMyDay, fetchMyTasks, fetchTasks, updateTaskWithNext } from '../api/tasks.api';
import { createReminder } from '../api/reminders.api';
import { afterTaskStatus, linkReminder } from '../utils/taskEffects';
import { syncReminderAlarms } from '../utils/reminderAlarms';
import { clock, onTimerChange, readTimer, timeLeft } from '../utils/taskTimer';
import { listMeta } from '../utils/taskLists';
import { formatTime, initials, rupees } from '../utils/format';
import { radius, spacing, useStyles, useTheme } from '../theme';

/**
 * My Tasks (the Tasks tab, Just me module design screens 10 and 14): every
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

// Screen 14's "Quick add": each opens the New task sheet with the title filled in.
const QUICK_ADD = [
  { icon: 'medkit-outline', title: 'Take medicine' },
  { icon: 'card-outline', title: 'Pay a bill' },
  { icon: 'barbell-outline', title: 'Workout' },
  { icon: 'call-outline', title: 'Call someone' },
  { icon: 'cart-outline', title: 'Buy something' },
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

// The filter next to the alarm button: whose tasks to show.
const WHO = [
  { key: 'all', label: 'All', menu: 'All tasks', icon: 'apps-outline' },
  { key: 'me', label: 'Just me', menu: 'Just me', icon: 'person-outline' },
  { key: 'groups', label: 'Groups', menu: 'Groups', icon: 'people-outline' },
];

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const idOf = (value) => String(value?._id ?? value ?? '');

// When an open task is due: "⏰ 10:00 AM", "⏰ Tomorrow, 9:00 AM", "Sat 10:00 AM", "12 Dec".
// A timer task due today shows its timer instead.
const whenLabel = (task) => {
  if (!task.dueAt) return null;
  const date = new Date(task.dueAt);
  const days = Math.floor((date.getTime() - startOfToday()) / DAY_MS);
  const bell = '';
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
  if (task.alert?.kind === 'timer' && task.alert.minutes) parts.push(`${task.alert.minutes} min timer`);
  if (task.alert?.kind === 'reminder' && task.dueAt) parts.push('reminder');
  if (task.amount != null) parts.push(rupees(task.amount));
  if (!parts.length && task.group) parts.push(listMeta(task.list || 'todo').label);
  return parts.join(' · ');
};

const MyTasksScreen = ({ navigation, route }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const look = tasksLook(theme);
  const { width: windowWidth } = useWindowDimensions();

  const [groups, setGroups] = useState([]);
  // Group tasks and own tasks (open ones, and those done today), together.
  const [tasks, setTasks] = useState(null);
  // Today, as the server sees it. Null until it answers, or when it cannot.
  const [day, setDay] = useState(null);
  const [failed, setFailed] = useState(false);
  const [timer, setTimer] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [refreshing, setRefreshing] = useState(false);
  // One list: Today, then Upcoming; what was done today stays folded away.
  const [view, setView] = useState('today');
  // Whose tasks: everything, only my own (no group), or only the groups'.
  const [who, setWho] = useState('all');
  // The All / Just me / Groups menu under its button, and where that button is.
  const [whoMenu, setWhoMenu] = useState(null);
  const whoButton = useRef(null);
  const openWhoMenu = () =>
    whoButton.current?.measureInWindow((x, y, width, height) =>
      setWhoMenu({ top: y + height + 6, right: Math.max(12, windowWidth - x - width) })
    );
  // "+ Task": the Who is this for? sheet, then the New task sheet for Just me.
  const [picking, setPicking] = useState(false);
  // { title } to fill in (a Quick add chip), {} for an empty sheet, or null.
  const [adding, setAdding] = useState(null);
  // The task tapped, open in the task sheet.
  const [editing, setEditing] = useState(null);

  // Home's "Add task" → Just me: open with the New task sheet up.
  const newTask = route?.params?.newTask;
  useEffect(() => {
    if (!newTask) return;
    setAdding({});
    navigation.setParams({ newTask: undefined });
  }, [newTask, navigation]);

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
    const keep = (t) => who === 'all' || (who === 'me' ? !t.group : Boolean(t.group));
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
  }, [tasks, day, who]);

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

  // How many days late an open task is (0 when it is not).
  const lateDays = (task) => {
    if (!task.dueAt || task.status === 'done') return 0;
    const days = Math.floor((new Date(task.dueAt).getTime() - startOfToday()) / DAY_MS);
    return days < 0 ? -days : 0;
  };

  // The right side of a task card: when it is due ("6:00 PM / Today").
  const whenOf = (task) => {
    if (task.status === 'done' || !task.dueAt) return null;
    const date = new Date(task.dueAt);
    const days = Math.floor((date.getTime() - startOfToday()) / DAY_MS);
    if (days < 0) return null;
    if (days === 0) {
      return task.alert?.kind === 'timer' && task.alert.minutes
        ? { top: `${task.alert.minutes} min`, sub: 'Timer' }
        : { top: formatTime(date), sub: 'Today' };
    }
    if (days === 1) return { top: formatTime(date), sub: 'Tomorrow' };
    if (days < 7) return { top: formatTime(date), sub: WEEKDAYS[date.getDay()].slice(0, 3) };
    return { top: `${date.getDate()} ${MONTHS[date.getMonth()].slice(0, 3)}`, sub: formatTime(date) };
  };

  // One task, in its own card like the group list: the group as a small
  // badge under the title, how late it is, and when it is due on the right.
  const renderTask = (task) => {
    const done = task.status === 'done';
    const late = lateDays(task);
    const when = whenOf(task);
    const type = task.group ? groupTypeMeta(task.group.groupType) : null;
    const extras = [];
    if (done) extras.push(task.completedAt ? `Done ${formatTime(task.completedAt)}` : 'Done');
    if (task.amount != null) extras.push(rupees(task.amount));
    return (
      <TouchableOpacity key={task._id} style={styles.taskCard} activeOpacity={0.85} onPress={() => setEditing(task)}>
        <TickBox round done={done} onPress={() => toggle(task)} label={task.title} />
        <View style={styles.taskBody}>
          <Text style={[styles.taskTitle, done && styles.taskTitleDone]} numberOfLines={2}>
            {task.title}
          </Text>
          <View style={styles.meta}>
            <View style={[styles.badge, { backgroundColor: type ? type.color : look.green }]}>
              {type ? (
                <Text style={styles.badgeText}>{initials(task.group.name)}</Text>
              ) : (
                <Ionicons name="person" size={9} color="#04121C" />
              )}
            </View>
            <Text style={styles.metaName} numberOfLines={1}>
              {task.group ? task.group.name : 'Personal'}
            </Text>
            {late ? (
              <>
                <Text style={styles.metaText}>·</Text>
                <Text style={[styles.metaLate, { color: look.orange }]}>{plural(late, 'day')} late</Text>
              </>
            ) : null}
            {extras.map((text) => (
              <React.Fragment key={text}>
                <Text style={styles.metaText}>·</Text>
                <Text style={styles.metaText}>{text}</Text>
              </React.Fragment>
            ))}
            {!done && task.alert?.kind === 'reminder' && task.dueAt ? (
              <>
                <Text style={styles.metaText}>·</Text>
                <Ionicons name="notifications-outline" size={12} color={theme.textMuted} />
              </>
            ) : null}
          </View>
        </View>
        {when ? (
          <View style={styles.when}>
            <Text style={styles.whenTop}>{when.top}</Text>
            <Text style={styles.whenSub}>{when.sub}</Text>
          </View>
        ) : null}
      </TouchableOpacity>
    );
  };

  const label = (title, count, color) => (
    <View style={styles.label}>
      <Text style={[styles.labelText, color && { color }]}>{title}</Text>
      <Text style={styles.labelCount}>{count}</Text>
    </View>
  );

  const emptyCard = (text) => (
    <Card style={styles.card}>
      <Text style={styles.empty}>{text}</Text>
    </Card>
  );

  const loadingFirst = tasks === null && day === null;
  // Screen 14: no group, no task of their own, nothing running.
  const starter = !loadingFirst && !failed && tasks !== null && !groups.length && !tasks.length && !timer;

  const openToday = buckets.today.filter((t) => t.status !== 'done');
  const overdue = openToday.filter((t) => lateDays(t) > 0);
  const laterToday = openToday.filter((t) => lateDays(t) === 0);
  const doneToday = buckets.done.length;
  const totalToday = openToday.length + doneToday;
  const nextUp = laterToday.find((t) => t.dueAt && new Date(t.dueAt).getTime() >= now);
  // With a filter on, the tabs stay so the filter can be changed back.
  const anything = who !== 'all' || buckets.today.length + buckets.upcoming.length + buckets.done.length > 0;

  const VIEWS = [
    { key: 'today', label: `Today ${openToday.length}` },
    { key: 'upcoming', label: `Upcoming ${buckets.upcoming.length}` },
    { key: 'done', label: `Done ${doneToday}` },
  ];

  // The ring on the summary card: done today out of everything for today.
  const ringSize = 48;
  const ringR = 19.5;
  const ringC = 2 * Math.PI * ringR;
  const ringShare = totalToday ? doneToday / totalToday : 0;

  return (
    <DarkScreen edges={TOP_ONLY}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.textMuted} />}
      >
        <View style={styles.header}>
          <View style={styles.headerText}>
            <Text style={styles.heading}>My Tasks</Text>
            <Text style={styles.date}>{todayLine()}</Text>
          </View>
          {starter ? null : (
            <TouchableOpacity
              ref={whoButton}
              style={styles.whoButton}
              activeOpacity={0.7}
              onPress={openWhoMenu}
              accessibilityRole="button"
              accessibilityLabel={`Showing ${WHO.find((o) => o.key === who).menu}. Change`}
            >
              <Ionicons name={WHO.find((o) => o.key === who).icon} size={14} color={theme.text} />
              <Text style={styles.whoButtonText}>{WHO.find((o) => o.key === who).label}</Text>
              <Ionicons name="chevron-down" size={13} color={theme.textMuted} />
            </TouchableOpacity>
          )}
          {starter ? null : (
            <TouchableOpacity
              style={styles.circleButton}
              activeOpacity={0.7}
              onPress={() => navigation.navigate('Reminders')}
              accessibilityRole="button"
              accessibilityLabel="Reminders"
            >
              <Ionicons name="alarm-outline" size={19} color={theme.text} />
            </TouchableOpacity>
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
            <Ionicons name="timer-outline" size={17} color={look.green} />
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
              <Ionicons name="person-circle-outline" size={40} color={look.green} />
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
                  <Ionicons name={item.icon} size={14} color={theme.textMuted} />
                  <Text style={styles.chipText}>{item.title}</Text>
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
                <Ionicons name="people-outline" size={20} color={theme.text} />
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
            {anything ? (
              <>
                <LinearGradient
                  colors={theme.isDark ? ['rgba(74,140,255,0.22)', 'rgba(0,229,160,0.13)'] : ['rgba(74,140,255,0.14)', 'rgba(0,229,160,0.10)']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.hero}
                >
                  <View style={styles.heroRow}>
                    <View style={styles.heroText}>
                      <Text style={styles.heroBig}>
                        {openToday.length ? `${openToday.length} to do today` : 'All clear today'}
                      </Text>
                      <Text style={styles.heroSub}>
                        {overdue.length ? (
                          <Text style={[styles.heroLate, { color: look.orange }]}>{overdue.length} overdue · </Text>
                        ) : null}
                        {doneToday} done
                      </Text>
                    </View>
                    <View style={styles.ring}>
                      <Svg width={ringSize} height={ringSize}>
                        <Circle cx={ringSize / 2} cy={ringSize / 2} r={ringR} stroke={theme.overlayStrong} strokeWidth={5} fill="none" />
                        <Circle
                          cx={ringSize / 2}
                          cy={ringSize / 2}
                          r={ringR}
                          stroke={look.green}
                          strokeWidth={5}
                          fill="none"
                          strokeLinecap="round"
                          strokeDasharray={`${ringC} ${ringC}`}
                          strokeDashoffset={ringC * (1 - ringShare)}
                          transform={`rotate(-90 ${ringSize / 2} ${ringSize / 2})`}
                        />
                      </Svg>
                      <Text style={styles.ringText}>
                        {doneToday}/{totalToday}
                      </Text>
                    </View>
                  </View>
                  {nextUp ? (
                    <View style={styles.next}>
                      <Ionicons name="time-outline" size={15} color={look.green} />
                      <Text style={styles.nextText} numberOfLines={1}>
                        Next: <Text style={styles.nextStrong}>{nextUp.title}</Text> at {formatTime(nextUp.dueAt)}
                      </Text>
                    </View>
                  ) : null}
                </LinearGradient>

                <SegmentedTabs items={VIEWS} value={view} onChange={setView} style={styles.tabs} />

                {view === 'today' ? (
                  openToday.length ? (
                    <>
                      {overdue.length ? label('Overdue', overdue.length, look.orange) : null}
                      {overdue.map(renderTask)}
                      {laterToday.length ? label(overdue.length ? 'Later today' : 'Today', laterToday.length) : null}
                      {laterToday.map(renderTask)}
                    </>
                  ) : (
                    emptyCard('Nothing left for today.')
                  )
                ) : view === 'upcoming' ? (
                  buckets.upcoming.length ? buckets.upcoming.map(renderTask) : emptyCard('Nothing coming up.')
                ) : buckets.done.length ? (
                  buckets.done.map(renderTask)
                ) : (
                  emptyCard('Nothing done yet today.')
                )}
              </>
            ) : (
              <Card style={styles.card}>
                <Text style={styles.empty}>
                  {failed && !tasks?.length
                    ? 'Could not load your tasks. Pull down to try again.'
                    : 'Your own tasks and every group’s show up here.'}
                </Text>
              </Card>
            )}
          </>
        )}
      </ScrollView>

      <Modal visible={Boolean(whoMenu)} transparent animationType="fade" onRequestClose={() => setWhoMenu(null)}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setWhoMenu(null)} accessibilityLabel="Close" />
        {whoMenu ? (
          <View style={[styles.menu, { top: whoMenu.top, right: whoMenu.right }]}>
            {WHO.map((option) => {
              const on = who === option.key;
              return (
                <TouchableOpacity
                  key={option.key}
                  style={[styles.menuRow, on && { backgroundColor: look.greenTint }]}
                  activeOpacity={0.8}
                  onPress={() => {
                    setWho(option.key);
                    setWhoMenu(null);
                  }}
                  accessibilityRole="menuitem"
                  accessibilityState={{ selected: on }}
                >
                  <Ionicons name={option.icon} size={16} color={on ? look.green : theme.textMuted} />
                  <Text style={[styles.menuText, on && { color: look.green }]}>{option.menu}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : null}
      </Modal>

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
    header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    headerText: { flex: 1 },
    heading: { color: theme.text, fontSize: 24, lineHeight: 30, fontWeight: '800' },
    date: { color: theme.textMuted, fontSize: 13, fontWeight: '600', marginTop: 1 },

    timer: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      marginTop: 16,
      paddingHorizontal: 14,
      height: 48,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: theme.isDark ? '#1B5A48' : look.greenBorder,
      backgroundColor: look.greenTint,
    },
    timerEmoji: { fontSize: 16 },
    timerTitle: { flex: 1, color: theme.text, fontSize: 14, fontWeight: '800' },
    timerOpen: { color: look.green, fontSize: 13, fontWeight: '800' },

    section: { marginTop: 18 },
    doneToggle: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 14,
      marginTop: 6,
    },
    doneToggleText: { color: theme.textMuted, fontSize: 13, fontWeight: '700' },
    center: { paddingVertical: 60, alignItems: 'center' },
    card: { paddingVertical: 6, marginTop: 14 },
    empty: { color: theme.textMuted, fontSize: 14, lineHeight: 21, textAlign: 'center', paddingVertical: 22 },

    welcome: { marginTop: 16, alignItems: 'center', paddingVertical: 22, paddingHorizontal: 20 },
    welcomeEmoji: { fontSize: 38 },
    welcomeTitle: { color: theme.text, fontSize: 18, fontWeight: '800', marginTop: 10, textAlign: 'center' },
    welcomeText: { color: theme.textMuted, fontSize: 13, lineHeight: 19, marginTop: 6, textAlign: 'center' },
    quickLabel: { marginTop: 18 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
    chip: {
      height: 36,
      borderRadius: 18,
      paddingHorizontal: 13,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: look.card,
      borderWidth: 1,
      borderColor: look.cardBorder,
    },
    chipText: { color: theme.text, fontSize: 13, fontWeight: '700' },
    action: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      marginTop: 12,
      padding: 13,
      borderRadius: 16,
      backgroundColor: look.card,
      borderWidth: 1,
      borderColor: look.cardBorder,
    },
    actionIcon: {
      width: 38,
      height: 38,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.overlay,
    },
    actionEmoji: { fontSize: 17 },
    actionBody: { flex: 1 },
    actionTitle: { color: theme.text, fontSize: 14, fontWeight: '700' },
    actionSub: { color: theme.textMuted, fontSize: 12, marginTop: 2 },

    fab: { position: 'absolute', right: 20, bottom: spacing.lg },

    circleButton: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.card,
      borderWidth: 1,
      borderColor: theme.border,
    },
    hero: {
      marginTop: 16,
      borderRadius: 22,
      padding: 16,
      borderWidth: 1,
      borderColor: theme.isDark ? 'rgba(0,229,160,0.28)' : 'rgba(14,124,131,0.25)',
    },
    heroRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    heroText: { flex: 1 },
    heroBig: { color: theme.text, fontSize: 21, fontWeight: '800' },
    heroSub: { color: theme.textMuted, fontSize: 13, fontWeight: '600', marginTop: 3 },
    heroLate: { fontWeight: '800' },
    ring: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
    ringText: { position: 'absolute', color: theme.text, fontSize: 11, fontWeight: '800' },
    next: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 12 },
    nextText: { flex: 1, color: theme.textMuted, fontSize: 12.5 },
    nextStrong: { color: theme.text, fontWeight: '700' },
    tabs: { marginTop: 14, marginBottom: 4 },
    whoButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      height: 40,
      paddingHorizontal: 12,
      borderRadius: 20,
      backgroundColor: theme.card,
      borderWidth: 1,
      borderColor: theme.border,
    },
    whoButtonText: { color: theme.text, fontSize: 13, fontWeight: '700' },
    menu: {
      position: 'absolute',
      width: 180,
      padding: 6,
      borderRadius: 14,
      backgroundColor: theme.isDark ? '#1A1E25' : theme.card,
      borderWidth: 1,
      borderColor: theme.border,
      shadowColor: '#000',
      shadowOpacity: 0.35,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 10 },
      elevation: 12,
    },
    menuRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, paddingVertical: 11, borderRadius: 9 },
    menuText: { color: theme.text, fontSize: 14, fontWeight: '600' },
    label: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 14, marginBottom: 8, paddingHorizontal: 4 },
    labelText: { color: theme.text, fontSize: 12, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase' },
    labelCount: { color: theme.textMuted, fontSize: 12, fontWeight: '800' },
    taskCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      padding: 13,
      marginBottom: 8,
      borderRadius: radius.lg,
      backgroundColor: look.card,
      borderWidth: 1,
      borderColor: look.cardBorder,
    },
    taskBody: { flex: 1 },
    taskTitle: { color: theme.text, fontSize: 15, fontWeight: '700' },
    taskTitleDone: { color: theme.textMuted, textDecorationLine: 'line-through' },
    meta: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4 },
    badge: { width: 16, height: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
    badgeText: { color: '#04121C', fontSize: 7.5, fontWeight: '900' },
    metaName: { flexShrink: 1, color: theme.textMuted, fontSize: 12 },
    metaText: { color: theme.textMuted, fontSize: 12 },
    metaLate: { fontSize: 12, fontWeight: '800' },
    when: { alignItems: 'flex-end' },
    whenTop: { color: theme.text, fontSize: 13, fontWeight: '800' },
    whenSub: { color: theme.textMuted, fontSize: 10.5, fontWeight: '600', marginTop: 2 },
  });
};

export default MyTasksScreen;
