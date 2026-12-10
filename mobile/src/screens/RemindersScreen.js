import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, RefreshControl, ActivityIndicator, StyleSheet } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import DarkScreen from '../components/DarkScreen';
import ReminderSheet from '../components/ReminderSheet';
import AppAlert from '../components/AppAlert';
import AlarmsOffBanner from '../components/AlarmsOffBanner';
import { BackHeader, KindPill } from '../components/spendingUi';
import { AddPill, Card, SectionLabel, SegmentedTabs, tasksLook } from '../components/tasksUi';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketProvider';
import useReminderActions from '../hooks/useReminderActions';
import { fetchMyReminders } from '../api/reminders.api';
import { fetchGroups } from '../api/groups.api';
import { nextRingAt, repeatOf } from '../utils/reminderAlarms';
import { formatTime } from '../utils/format';
import { spacing, useStyles, useTheme } from '../theme';

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const REPEAT_WORDS = { daily: 'every day', weekly: 'every week', monthly: 'every month' };

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'mine', label: 'Just me', emoji: '\u{1F64B}' },
  { key: 'groups', label: 'Groups', emoji: '\u{1F465}' },
];

// On for me: not switched off for everybody, and not by me for myself.
const isOn = (reminder) => Boolean(reminder?.enabled) && !reminder?.muted;
const idOf = (value) => String(value?._id ?? value ?? '');

const dayStart = (ms) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

// "9:00 PM" today, "Sat 10:00 AM" this week, "12 Dec, 10:00 AM" after that.
const timeOf = (ms) => {
  const date = new Date(ms);
  const days = Math.round((dayStart(ms) - dayStart(Date.now())) / DAY_MS);
  if (days === 0) return formatTime(date);
  if (days > 0 && days < 7) return `${WEEKDAYS[date.getDay()]} ${formatTime(date)}`;
  return `${date.getDate()} ${MONTHS[date.getMonth()]}, ${formatTime(date)}`;
};

/**
 * Every reminder that can ring for me (Just me module, design screen 13): my
 * own, the shared ones from all my groups and my private ones in them, each
 * marked Personal or with its group. The filter shows only one kind. Opened
 * from Home and from the ⏰ on My Day. "+ Reminder" makes a personal one; a
 * group's own are made from that group. Tapping one edits it, and turns it
 * off or back on for me.
 */
const RemindersScreen = ({ navigation, route }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const look = tasksLook(theme);
  const { user } = useAuth();
  const { socket, connected } = useSocket();

  const [reminders, setReminders] = useState([]);
  const [groupTypes, setGroupTypes] = useState({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState('all');

  const load = useCallback(async () => {
    // Only for each group's emoji on its pill: the list does not wait for it.
    fetchGroups()
      .then((groups) => setGroupTypes(Object.fromEntries(groups.map((g) => [String(g._id), g.groupType]))))
      .catch(() => {});
    try {
      // An "also ring 1 hour before" is a second ring of the same reminder,
      // not one more to list: it is switched and edited through its reminder.
      setReminders((await fetchMyReminders()).filter((reminder) => !reminder.earlyOf));
    } catch (err) {
      AppAlert.alert('Could not load reminders', err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // Another member set, moved or deleted a reminder while this is open.
  useEffect(() => {
    if (!socket || !connected) return undefined;
    socket.on('reminder:changed', load);
    return () => socket.off('reminder:changed', load);
  }, [socket, connected, load]);

  const actions = useReminderActions({ groupId: null, userId: user?._id, setReminders });

  // Home's "Add reminder" → Just me: open with the new-reminder sheet up.
  const newReminder = route?.params?.newReminder;
  useEffect(() => {
    if (!newReminder) return;
    actions.openNew();
    navigation.setParams({ newReminder: undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newReminder, navigation]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const sections = useMemo(() => {
    const now = Date.now();
    const weekEnd = dayStart(now) + 7 * DAY_MS;
    const keep = (r) => (filter === 'all' ? true : filter === 'mine' ? !r.group : Boolean(r.group));
    const rows = reminders
      .filter(keep)
      .map((reminder) => ({ ...reminder, ringsAt: nextRingAt(reminder, now) }))
      .sort((a, b) => (a.ringsAt ?? Infinity) - (b.ringsAt ?? Infinity));
    const waiting = rows.filter((r) => isOn(r) && r.ringsAt);
    const built = [
      { title: 'Today', data: waiting.filter((r) => dayStart(r.ringsAt) === dayStart(now)) },
      { title: 'This week', data: waiting.filter((r) => dayStart(r.ringsAt) > dayStart(now) && r.ringsAt < weekEnd) },
      { title: 'Later', data: waiting.filter((r) => r.ringsAt >= weekEnd) },
      { title: 'Turned off', data: rows.filter((r) => !isOn(r) && r.ringsAt), off: true },
      {
        title: 'Past',
        data: rows.filter((r) => !r.ringsAt).sort((a, b) => new Date(b.remindAt) - new Date(a.remindAt)),
        off: true,
      },
    ];
    return built.filter((section) => section.data.length);
  }, [reminders, filter]);

  // "9:00 PM · every day", "10:00 AM · set by Aman", "Sat 10:00 AM · from a task"
  const lineOf = (r) => {
    const parts = [timeOf(r.ringsAt ?? new Date(r.remindAt).getTime())];
    const repeat = repeatOf(r);
    if (repeat) parts.push(REPEAT_WORDS[repeat]);
    if (r.task) parts.push('from a task');
    const setBy = r.createdBy?.name;
    if (setBy && idOf(r.createdBy) !== String(user?._id)) parts.push(`set by ${setBy.split(' ')[0]}`);
    if (isOn(r) && r.ringsAt && r.rings === false) parts.push('group muted');
    return parts.join(' · ');
  };

  const editing = actions.sheetProps.reminder;

  return (
    <DarkScreen>
      <View style={styles.top}>
        <BackHeader title="Reminders" onBack={() => navigation.goBack()} />
      </View>

      <AlarmsOffBanner />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.textMuted} />}
      >
        <SegmentedTabs items={FILTERS} value={filter} onChange={setFilter} />

        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator color={look.green} />
          </View>
        ) : sections.length ? (
          sections.map((section) => (
            <View key={section.title}>
              <SectionLabel title={section.title} style={styles.label} />
              <Card style={styles.card}>
                {section.data.map((r, index) => (
                  <TouchableOpacity
                    key={r._id}
                    style={[styles.row, index < section.data.length - 1 && styles.rowLine, section.off && styles.rowOff]}
                    activeOpacity={0.85}
                    onPress={() => actions.openEdit(r)}
                    accessibilityRole="button"
                    accessibilityLabel={`${r.title}, ${lineOf(r)}`}
                  >
                    <Text style={styles.emoji}>{String(r.icon ?? '').startsWith('airplane') ? '✈️' : '⏰'}</Text>
                    <View style={styles.body}>
                      <Text style={styles.title} numberOfLines={1}>
                        {r.title}
                      </Text>
                      <Text style={styles.meta} numberOfLines={1}>
                        {lineOf(r)}
                      </Text>
                    </View>
                    {r.group ? (
                      <KindPill group={{ name: r.groupName, groupType: groupTypes[idOf(r.group)] }} />
                    ) : (
                      <KindPill label="Personal" emoji={'\u{1F64B}'} />
                    )}
                  </TouchableOpacity>
                ))}
              </Card>
            </View>
          ))
        ) : (
          <Card style={[styles.card, styles.emptyCard]}>
            <Text style={styles.empty}>
              {filter === 'groups'
                ? 'No group reminders. A group sets its own from its Reminders tab.'
                : filter === 'mine'
                  ? 'None of your own yet. Tap + Reminder to set one that rings like an alarm.'
                  : 'No reminders yet. Tap + Reminder to set one for yourself, or add one from a group.'}
            </Text>
          </Card>
        )}
      </ScrollView>

      <AddPill label="Reminder" style={styles.fab} onPress={() => actions.openNew()} />

      <ReminderSheet
        {...actions.sheetProps}
        switchedOn={isOn(editing)}
        onSwitch={
          editing
            ? () => {
                actions.toggle(editing);
                actions.sheetProps.onClose();
              }
            : undefined
        }
      />
    </DarkScreen>
  );
};

const makeStyles = (theme) => {
  const look = tasksLook(theme);
  return StyleSheet.create({
    top: { paddingHorizontal: 20 },
    content: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 130 },
    center: { paddingVertical: 60, alignItems: 'center' },
    label: { marginTop: 16 },
    card: { paddingVertical: 4 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11 },
    rowLine: { borderBottomWidth: 1, borderBottomColor: look.line },
    rowOff: { opacity: 0.55 },
    emoji: { fontSize: 18 },
    body: { flex: 1 },
    title: { color: theme.text, fontSize: 14, fontWeight: '700' },
    meta: { color: theme.textMuted, fontSize: 12, marginTop: 2 },
    emptyCard: { marginTop: 16 },
    empty: { color: theme.textMuted, fontSize: 13, lineHeight: 19, textAlign: 'center', paddingVertical: 20 },
    fab: { position: 'absolute', right: 20, bottom: spacing.lg },
  });
};

export default RemindersScreen;
