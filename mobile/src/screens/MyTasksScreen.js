import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  SectionList,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  Modal,
  Pressable,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from '@react-navigation/native';
import DarkScreen, { TOP_ONLY } from '../components/DarkScreen';
import AppAlert from '../components/AppAlert';
import { useAuth } from '../context/AuthContext';
import { fetchGroups } from '../api/groups.api';
import { fetchTasks, fetchMyDay, updateTask } from '../api/tasks.api';
import { clock, onTimerChange, readTimer, timeLeft } from '../utils/taskTimer';
import { groupTypeMeta } from '../utils/groupTypes';
import { formatTime, isToday } from '../utils/format';
import { radius, spacing, useStyles, useTheme } from '../theme';

/**
 * My Day: every task from every group the person is in, on one screen.
 * Today comes from the server in one call (GET /tasks/my-day: what is due
 * today or overdue, and mine or nobody's). Upcoming and Done are read group by
 * group, and stand in for Today on a server from before my-day existed.
 */

const PRIORITY_COLOR = { high: '#F87171', med: '#F5B342', low: '#17E695' };

const VIEWS = [
  { key: 'today', label: 'Today' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'done', label: 'Done' },
];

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

// "Tomorrow, 9:00 AM" / "Fri 5 Dec, 6:00 PM"
const dueLabel = (value) => {
  if (!value) return 'No due date';
  const date = new Date(value);
  if (isToday(value)) return formatTime(date);
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const day =
    date.toDateString() === tomorrow.toDateString()
      ? 'Tomorrow'
      : date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  return `${day}, ${formatTime(date)}`;
};

const MyTasksScreen = ({ navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const { user } = useAuth();
  const firstName = (user?.name || '').split(' ')[0];

  const [groups, setGroups] = useState([]);
  const [tasks, setTasks] = useState(null);
  // Today, as the server sees it. Null until it answers, or when it cannot.
  const [day, setDay] = useState(null);
  const [timer, setTimer] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [view, setView] = useState('today');
  const [refreshing, setRefreshing] = useState(false);
  const [picking, setPicking] = useState(false);

  const load = useCallback(async () => {
    fetchMyDay()
      .then((result) => setDay(Array.isArray(result?.tasks) ? result.tasks : null))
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

  // The running timer's banner counts down.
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
    const tomorrow0 = today0 + 24 * 60 * 60 * 1000;
    const due = (t) => (t.dueAt ? new Date(t.dueAt).getTime() : null);
    const byDue = (a, b) => (due(a) ?? Infinity) - (due(b) ?? Infinity);
    const open = all.filter((t) => t.status !== 'done');
    const mine = day ? day.filter((t) => t.status !== 'done') : open;
    const overdue = mine.filter((t) => due(t) !== null && due(t) < today0).sort(byDue);
    const today = mine.filter((t) => due(t) !== null && due(t) >= today0 && due(t) < tomorrow0).sort(byDue);
    const upcoming = open.filter((t) => due(t) === null || due(t) >= tomorrow0).sort(byDue);
    const done = all
      .filter((t) => t.status === 'done')
      .sort((a, b) => new Date(b.updatedAt ?? 0) - new Date(a.updatedAt ?? 0));
    return { overdue, today, upcoming, done };
  }, [tasks, day]);

  const sections = useMemo(() => {
    if (view === 'today') {
      return [
        buckets.overdue.length && { key: 'overdue', title: 'Overdue', accent: '#F87171', data: buckets.overdue },
        buckets.today.length && { key: 'today', title: 'Today', accent: '#F5B342', data: buckets.today },
      ].filter(Boolean);
    }
    if (view === 'upcoming') {
      return buckets.upcoming.length
        ? [{ key: 'upcoming', title: 'Coming up', accent: theme.accentBlue, data: buckets.upcoming }]
        : [];
    }
    return buckets.done.length
      ? [{ key: 'done', title: 'Completed', accent: theme.accentGreen, data: buckets.done }]
      : [];
  }, [view, buckets, theme]);

  const counts = {
    today: buckets.overdue.length + buckets.today.length,
    upcoming: buckets.upcoming.length,
    done: buckets.done.length,
  };
  const groupsToday = new Set([...buckets.overdue, ...buckets.today].map((t) => t.group._id)).size;

  const toggle = async (task) => {
    const nextStatus = task.status === 'done' ? 'open' : 'done';
    const set = (status) => (prev) => prev && prev.map((t) => (t._id === task._id ? { ...t, status } : t));
    setTasks(set(nextStatus));
    setDay(set(nextStatus));
    try {
      await updateTask(task._id, { status: nextStatus });
    } catch (err) {
      setTasks(set(task.status));
      setDay(set(task.status));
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

  const renderTask = ({ item }) => {
    const done = item.status === 'done';
    const type = groupTypeMeta(item.group.groupType);
    const late = !done && item.dueAt && new Date(item.dueAt).getTime() < startOfToday();
    return (
      <TouchableOpacity
        style={styles.card}
        activeOpacity={0.85}
        onPress={() => navigation.navigate('TaskDetail', { taskId: item._id })}
      >
        <TouchableOpacity
          style={[styles.check, done && styles.checkDone]}
          onPress={() => toggle(item)}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          activeOpacity={0.7}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: done }}
        >
          {done && <Ionicons name="checkmark" size={14} color="#04241A" />}
        </TouchableOpacity>
        <View style={styles.cardBody}>
          <Text style={[styles.title, done && styles.titleDone]} numberOfLines={2}>
            {item.title}
          </Text>
          <View style={styles.metaRow}>
            <View style={[styles.groupChip, { backgroundColor: `${type.color}22` }]}>
              <Ionicons name={type.icon} size={10} color={theme.ink(type.color)} />
              <Text style={[styles.groupChipText, { color: theme.ink(type.color) }]} numberOfLines={1}>
                {item.group.name}
              </Text>
            </View>
            {item.alert ? (
              <Ionicons
                name={item.alert.kind === 'timer' ? 'timer-outline' : 'alarm-outline'}
                size={12}
                color={theme.accentGreen}
              />
            ) : null}
            <Text style={[styles.due, late && { color: '#F87171' }]} numberOfLines={1}>
              {dueLabel(item.dueAt)}
            </Text>
          </View>
        </View>
        {!!PRIORITY_COLOR[item.priority] && !done && (
          <View style={[styles.priority, { backgroundColor: PRIORITY_COLOR[item.priority] }]} />
        )}
      </TouchableOpacity>
    );
  };

  const emptyText = {
    today: tasks?.length ? 'Nothing due today. Enjoy it.' : 'No tasks yet',
    upcoming: 'Nothing coming up.',
    done: 'Nothing ticked off yet.',
  }[view];

  return (
    <DarkScreen edges={TOP_ONLY}>
      <View style={styles.top}>
        <Text style={styles.kicker}>MY DAY</Text>
        <Text style={styles.heading}>
          {greeting()}
          {firstName ? `, ${firstName}` : ''}
        </Text>
        <Text style={styles.sub}>
          {tasks === null
            ? 'Gathering your tasks...'
            : counts.today
              ? `${counts.today} task${counts.today === 1 ? '' : 's'} today across ${groupsToday} group${groupsToday === 1 ? '' : 's'}`
              : 'All your tasks from every group, in one place'}
        </Text>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.views} contentContainerStyle={styles.viewsContent}>
          {VIEWS.map((option) => {
            const active = view === option.key;
            return (
              <TouchableOpacity
                key={option.key}
                style={[styles.view, active && styles.viewActive]}
                activeOpacity={0.8}
                onPress={() => setView(option.key)}
              >
                <Text style={[styles.viewText, active && styles.viewTextActive]}>{option.label}</Text>
                <Text style={[styles.viewCount, active && styles.viewTextActive]}>{counts[option.key]}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {timer ? (
        <TouchableOpacity
          style={styles.timerBanner}
          activeOpacity={0.85}
          onPress={() => navigation.navigate('Timer', { taskId: timer.taskId })}
          accessibilityLabel={`Timer on ${timer.title}. Open it`}
        >
          <Ionicons name="timer-outline" size={18} color={theme.accentGreen} />
          <Text style={styles.timerTitle} numberOfLines={1}>
            {timer.title}
          </Text>
          <Text style={styles.timerClock}>{timer.endsAt ? clock(timeLeft(timer, now)) : 'Paused'}</Text>
        </TouchableOpacity>
      ) : null}

      {tasks === null && day === null ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.accentGreen} />
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(item) => item._id}
          renderItem={renderTask}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.textMuted} />}
          renderSectionHeader={({ section }) => (
            <View style={styles.sectionHeader}>
              <View style={[styles.sectionDot, { backgroundColor: section.accent }]} />
              <Text style={styles.sectionTitle}>{section.title}</Text>
              <Text style={styles.sectionCount}>{section.data.length}</Text>
            </View>
          )}
          ListEmptyComponent={
            <View style={styles.empty}>
              <LinearGradient colors={theme.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.emptyIcon}>
                <Ionicons name="checkbox" size={28} color="#04121C" />
              </LinearGradient>
              <Text style={styles.emptyTitle}>{emptyText}</Text>
              <Text style={styles.emptyBody}>
                Groceries, rent, packing lists, work: tasks from every group show up here.
              </Text>
            </View>
          }
        />
      )}

      <TouchableOpacity
        style={styles.fab}
        activeOpacity={0.9}
        onPress={() => (groups.length ? setPicking(true) : navigation.navigate('GroupAction'))}
        accessibilityLabel="Add a task"
      >
        <LinearGradient colors={theme.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.fabInner}>
          <Ionicons name="add" size={22} color="#04121C" />
          <Text style={styles.fabText}>Task</Text>
        </LinearGradient>
      </TouchableOpacity>

      {/* Every task belongs to a group, so adding one starts with which. */}
      <Modal visible={picking} transparent animationType="slide" onRequestClose={() => setPicking(false)}>
        <View style={styles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setPicking(false)} />
          <View style={styles.sheet}>
            <View style={styles.handle} />
            <Text style={styles.sheetTitle}>Add a task to...</Text>
            <ScrollView style={styles.sheetList}>
              {groups.map((group) => {
                const type = groupTypeMeta(group.groupType);
                return (
                  <TouchableOpacity key={group._id} style={styles.pickRow} activeOpacity={0.8} onPress={() => openGroupTasks(group)}>
                    <View style={[styles.pickIcon, { backgroundColor: `${type.color}26` }]}>
                      <Ionicons name={type.icon} size={16} color={theme.ink(type.color)} />
                    </View>
                    <Text style={styles.pickName} numberOfLines={1}>
                      {group.name}
                    </Text>
                    <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </DarkScreen>
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    timerBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginHorizontal: spacing.md,
      marginBottom: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: 12,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: `${theme.accentGreen}55`,
      backgroundColor: `${theme.accentGreen}14`,
    },
    timerTitle: { flex: 1, color: theme.text, fontSize: 14, fontWeight: '700' },
    timerClock: { color: theme.text, fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] },
    top: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
    kicker: { color: theme.accentGreen, fontSize: 12, fontWeight: '800', letterSpacing: 1.2 },
    heading: { color: theme.text, fontSize: 28, fontWeight: '800', marginTop: 4 },
    sub: { color: theme.textMuted, fontSize: 14, marginTop: 4 },
    views: { marginTop: spacing.lg, marginHorizontal: -spacing.lg, flexGrow: 0 },
    viewsContent: { paddingHorizontal: spacing.lg, gap: spacing.sm },
    view: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      height: 36,
      paddingHorizontal: 16,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.card,
    },
    viewActive: { backgroundColor: theme.accentGreen, borderColor: theme.accentGreen },
    viewText: { color: theme.text, fontSize: 13, fontWeight: '700' },
    viewCount: { color: theme.textMuted, fontSize: 12, fontWeight: '700' },
    viewTextActive: { color: '#04121C' },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    list: { paddingHorizontal: spacing.md, paddingTop: spacing.md, paddingBottom: 120 },
    sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: spacing.xs, paddingVertical: spacing.sm },
    sectionDot: { width: 8, height: 8, borderRadius: 4 },
    sectionTitle: { color: theme.text, fontSize: 13, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6 },
    sectionCount: { color: theme.textMuted, fontSize: 12, fontWeight: '700' },
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      padding: spacing.md,
      marginBottom: spacing.sm,
      borderRadius: radius.lg,
      backgroundColor: theme.overlayFaint,
      borderWidth: 1,
      borderColor: theme.border,
    },
    check: {
      width: 24,
      height: 24,
      borderRadius: 12,
      borderWidth: 2,
      borderColor: theme.textMuted,
      alignItems: 'center',
      justifyContent: 'center',
    },
    checkDone: { backgroundColor: theme.accentGreen, borderColor: theme.accentGreen },
    cardBody: { flex: 1 },
    title: { color: theme.text, fontSize: 15, fontWeight: '700' },
    titleDone: { color: theme.textMuted, textDecorationLine: 'line-through' },
    metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
    groupChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      height: 20,
      borderRadius: 10,
      maxWidth: '60%',
    },
    groupChipText: { fontSize: 11, fontWeight: '700' },
    due: { color: theme.textMuted, fontSize: 12, flexShrink: 1 },
    priority: { width: 8, height: 8, borderRadius: 4 },
    empty: { alignItems: 'center', paddingVertical: spacing.xl * 2, paddingHorizontal: spacing.lg },
    emptyIcon: { width: 64, height: 64, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
    emptyTitle: { color: theme.text, fontSize: 17, fontWeight: '700', marginTop: spacing.md },
    emptyBody: { color: theme.textMuted, fontSize: 13, lineHeight: 20, textAlign: 'center', marginTop: spacing.sm },
    fab: { position: 'absolute', right: spacing.lg, bottom: spacing.lg },
    fabInner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      height: 52,
      paddingHorizontal: 20,
      borderRadius: 26,
    },
    fabText: { color: '#04121C', fontSize: 15, fontWeight: '800' },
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
    pickIcon: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
    pickName: { flex: 1, color: theme.text, fontSize: 15, fontWeight: '600' },
  });

export default MyTasksScreen;
