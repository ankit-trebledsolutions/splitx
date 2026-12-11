import React, { useMemo } from 'react';
import {
  View,
  Text,
  SectionList,
  Switch,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import StatTile from '../../components/StatTile';
import { radius, spacing, useStyles, useTheme } from '../../theme';
import { formatDateTime, formatTime, isToday } from '../../utils/format';
import { nextRingAt, repeatOf } from '../../utils/reminderAlarms';
import AppSwitch from '../../components/AppSwitch';


// On for me: not switched off for everybody, and not by me for myself.
const isOn = (reminder) => reminder.enabled && !reminder.muted;

const REPEAT_LABEL = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };

/**
 * A list of reminders: a group's Reminders tab, and the "Reminders" screen
 * that shows every one of mine (there with `showGroup`, since they come from
 * different groups).
 *
 *   onToggle   the switch: on or off for me
 *   onOpen     a tap on a reminder (edit it)
 */
const RemindersTab = ({
  reminders,
  loading,
  onToggle,
  onOpen,
  showGroup = false,
  emptyText = 'No reminders yet — save a task and Daizo will offer to set one.',
  refreshing,
  onRefresh,
}) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const { sections, stats } = useMemo(() => {
    const now = Date.now();
    // A weekly reminder is listed at its next turn, not at the date it began.
    const rows = reminders
      .map((reminder) => ({ ...reminder, ringsAt: nextRingAt(reminder, now) }))
      .sort((a, b) => (a.ringsAt ?? Infinity) - (b.ringsAt ?? Infinity));

    const off = rows.filter((r) => !isOn(r) && r.ringsAt);
    const past = rows
      .filter((r) => !r.ringsAt)
      .sort((a, b) => new Date(b.remindAt) - new Date(a.remindAt));
    const waiting = rows.filter((r) => isOn(r) && r.ringsAt);
    const today = waiting.filter((r) => isToday(r.ringsAt));
    const upcoming = waiting.filter((r) => !isToday(r.ringsAt));

    const built = [];
    if (today.length) built.push({ title: 'Today', accent: theme.warning, data: today });
    if (upcoming.length) built.push({ title: 'Upcoming', accent: theme.accentBlue, data: upcoming });
    if (off.length) built.push({ title: 'Turned off', accent: theme.textMuted, data: off });
    if (past.length) built.push({ title: 'Past', accent: theme.textMuted, data: past });

    return {
      sections: built,
      stats: { active: waiting.length, today: today.length, off: off.length },
    };
  }, [reminders]);

  if (loading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={theme.accentGreen} />
      </View>
    );
  }

  const renderReminder = ({ item }) => {
    const done = !item.ringsAt;
    const on = isOn(item);
    const at = item.ringsAt ?? item.remindAt;
    // On, but silent on this phone: someone else's reminder in a group I muted.
    // A task's reminder for its assignees: it rings only on their phones, so
    // on anyone else's it is "for the assignee", not muted.
    const forAssignees = item.scope !== 'me' && item.scope !== 'people' && item.audience === 'assignees';
    const silenced = on && !done && item.rings === false && !forAssignees;

    return (
      <TouchableOpacity
        style={[styles.card, (!on || done) && styles.cardOff]}
        activeOpacity={0.8}
        disabled={!onOpen}
        onPress={() => onOpen?.(item)}
      >
        <View style={styles.icon}>
          <Ionicons name={item.icon || 'alarm-outline'} size={18} color={theme.text} />
        </View>

        <View style={styles.body}>
          <Text style={styles.title} numberOfLines={1}>
            {item.title}
          </Text>
          {item.subtitle ? (
            <Text style={styles.subtitle} numberOfLines={1}>
              {item.subtitle}
            </Text>
          ) : null}

          <View style={styles.metaRow}>
            <Ionicons name="time-outline" size={11} color={theme.accentGreen} />
            <Text style={styles.metaText}>
              {isToday(at) ? `Today · ${formatTime(at)}` : formatDateTime(at)}
            </Text>
            {repeatOf(item) ? (
              <View style={styles.chip}>
                <Ionicons name="repeat-outline" size={9} color={theme.textMuted} />
                <Text style={styles.chipText}>{REPEAT_LABEL[repeatOf(item)]}</Text>
              </View>
            ) : null}
          </View>

          <View style={styles.metaRow}>
            <View style={styles.chip}>
              <Ionicons
                name={item.scope === 'me' || item.scope === 'people' || forAssignees ? 'person-outline' : 'people-outline'}
                size={9}
                color={theme.textMuted}
              />
              <Text style={styles.chipText} numberOfLines={1}>
                {showGroup
                  ? item.groupName ?? 'Personal'
                  : item.scope === 'me'
                    ? 'Just Me'
                    : item.scope === 'people'
                      ? (item.people ?? []).map((p) => p?.name?.split(' ')[0]).filter(Boolean).join(', ') || 'Picked people'
                      : forAssignees
                        ? item.rings ? 'Assigned to you' : 'For the assignee'
                        : 'Group'}
              </Text>
            </View>
            {silenced ? (
              <View style={styles.chip}>
                <Ionicons name="notifications-off-outline" size={9} color={theme.warning} />
                <Text style={[styles.chipText, styles.chipWarn]}>Group muted</Text>
              </View>
            ) : null}
          </View>
        </View>

        {done ? (
          <Ionicons name="checkmark-done-outline" size={18} color={theme.textMuted} />
        ) : (
          <AppSwitch
            value={on}
            onValueChange={() => onToggle?.(item)}
            trackColor={{ false: theme.overlayStrong, true: theme.accentFill }}
            thumbColor="#FFFFFF"
            ios_backgroundColor="rgba(255,255,255,0.14)"
          />
        )}
      </TouchableOpacity>
    );
  };

  return (
    <SectionList
      sections={sections}
      keyExtractor={(item) => item._id}
      renderItem={renderReminder}
      stickySectionHeadersEnabled={false}
      contentContainerStyle={styles.list}
      showsVerticalScrollIndicator={false}
      refreshControl={
        onRefresh ? (
          <RefreshControl
            refreshing={Boolean(refreshing)}
            onRefresh={onRefresh}
            tintColor={theme.accentGreen}
          />
        ) : undefined
      }
      ListHeaderComponent={
        <View style={styles.statRow}>
          <StatTile value={stats.active} label="Active" color={theme.accentBlue} />
          <StatTile value={stats.today} label="Today" color={theme.warning} />
          <StatTile value={stats.off} label="Off" color={theme.textMuted} />
        </View>
      }
      renderSectionHeader={({ section }) => (
        <View style={styles.sectionHeader}>
          <View style={[styles.sectionDot, { backgroundColor: section.accent }]} />
          <Text style={styles.sectionTitle}>{section.title.toUpperCase()}</Text>
          <View style={styles.sectionCount}>
            <Text style={styles.sectionCountText}>{section.data.length}</Text>
          </View>
        </View>
      )}
      ListEmptyComponent={<Text style={styles.empty}>{emptyText}</Text>}
    />
  );
};

const makeStyles = (theme) => StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { paddingHorizontal: spacing.md, paddingBottom: 100 },
  statRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  empty: {
    color: theme.textMuted,
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
    marginTop: spacing.xl,
    paddingHorizontal: spacing.md,
  },

  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  sectionDot: { width: 6, height: 6, borderRadius: 3 },
  sectionTitle: { color: theme.textMuted, fontSize: 10, fontWeight: '800', letterSpacing: 0.9 },
  sectionCount: {
    backgroundColor: theme.overlay,
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  sectionCountText: { color: theme.textMuted, fontSize: 9, fontWeight: '700' },

  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  cardOff: { opacity: 0.55 },
  icon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: theme.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
  },
  body: { flex: 1, marginRight: spacing.sm },
  title: { color: theme.text, fontSize: 14, fontWeight: '600' },
  subtitle: { color: theme.textMuted, fontSize: 11, marginTop: 2 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 5 },
  metaText: { color: theme.accentGreen, fontSize: 10, fontWeight: '600' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    maxWidth: 170,
    backgroundColor: theme.overlay,
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  chipText: { color: theme.textMuted, fontSize: 9, fontWeight: '600' },
  chipWarn: { color: theme.warning },
});

export default RemindersTab;
