import React, { useMemo } from 'react';
import { View, Text, SectionList, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import MemberAvatars from '../../../components/MemberAvatars';
import StatTile from '../../../components/StatTile';
import { radius, spacing, useStyles, useTheme } from '../../../theme';
import { formatDateTime, isToday, usd } from '../../../utils/format';

const PRIORITY_COLOR = { high: '#F87171', med: '#F5B342', low: '#17E695' };
const firstName = (user) => String(user?.name ?? '').trim().split(/\s+/)[0] || 'someone';

/**
 * The Today / Upcoming / Completed layout every list used before lists
 * existed, and still the one for chores, bills, repairs and to-dos. A bill
 * shows its amount; a task with a reminder or a timer shows its little icon.
 */
const PlainList = ({ tasks, currentUserId, onToggle, onOpenTask, emptyText, header }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const { sections, stats } = useMemo(() => {
    const open = tasks.filter((t) => t.status === 'open');
    const done = tasks.filter((t) => t.status === 'done');
    const today = open.filter((t) => isToday(t.dueAt));
    const upcoming = open.filter((t) => !isToday(t.dueAt));

    const built = [];
    if (today.length) built.push({ title: 'Today', accent: '#F5B342', data: today });
    if (upcoming.length) built.push({ title: 'Upcoming', accent: theme.accentBlue, data: upcoming });
    if (done.length) built.push({ title: 'Completed', accent: theme.accentGreen, data: done });

    return {
      sections: built,
      stats: { open: open.length, today: today.length, done: done.length },
    };
  }, [tasks, theme]);

  const renderTask = ({ item }) => {
    const isDone = item.status === 'done';
    const by = isDone && item.completedBy ? item.completedBy : null;
    const meta = by
      ? String(by._id) === String(currentUserId)
        ? 'Ticked by you'
        : `Ticked by ${firstName(by)}`
      : item.dueAt
        ? `Due ${formatDateTime(item.dueAt)}`
        : 'No due date';
    return (
      <TouchableOpacity style={styles.card} activeOpacity={0.85} onPress={() => onOpenTask?.(item)}>
        <TouchableOpacity
          style={[styles.checkbox, isDone && styles.checkboxDone]}
          onPress={() => onToggle?.(item)}
          hitSlop={styles.hitSlop}
          activeOpacity={0.7}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: isDone }}
          accessibilityLabel={item.title}
        >
          {isDone && <Ionicons name="checkmark" size={13} color="#04241A" />}
        </TouchableOpacity>

        <View style={styles.cardBody}>
          <Text style={[styles.title, isDone && styles.titleDone]} numberOfLines={1}>
            {item.title}
          </Text>
          <View style={styles.metaRow}>
            {item.alert ? (
              <Ionicons
                name={item.alert.kind === 'timer' ? 'timer-outline' : 'alarm-outline'}
                size={12}
                color={theme.accentGreen}
              />
            ) : null}
            <Text style={styles.meta} numberOfLines={1}>
              {meta}
            </Text>
          </View>
          {item.source?.text ? (
            <Text style={styles.source} numberOfLines={1}>
              From chat: “{item.source.text}”
            </Text>
          ) : null}
        </View>

        <View style={styles.cardRight}>
          {item.amount != null ? (
            <Text style={[styles.amount, isDone && styles.amountDone]}>{usd(item.amount)}</Text>
          ) : (
            <View style={[styles.priorityDot, { backgroundColor: PRIORITY_COLOR[item.priority] ?? '#F5B342' }]} />
          )}
          {item.assignees?.length ? <MemberAvatars users={item.assignees} size={20} max={3} /> : null}
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SectionList
      sections={sections}
      keyExtractor={(item) => item._id}
      renderItem={renderTask}
      stickySectionHeadersEnabled={false}
      contentContainerStyle={styles.list}
      showsVerticalScrollIndicator={false}
      ListHeaderComponent={
        <>
          {header}
          <View style={styles.statRow}>
            <StatTile value={stats.open} label="Open" color={theme.accentBlue} />
            <StatTile value={stats.today} label="Today" color="#F5B342" />
            <StatTile value={stats.done} label="Done" color={theme.accentGreen} />
          </View>
        </>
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

const makeStyles = (theme) =>
  StyleSheet.create({
    hitSlop: { top: 10, bottom: 10, left: 10, right: 10 },
    list: { paddingHorizontal: spacing.md, paddingBottom: 110 },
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
    checkbox: {
      width: 22,
      height: 22,
      borderRadius: 7,
      borderWidth: 1.5,
      borderColor: theme.textMuted,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: spacing.md,
    },
    checkboxDone: { backgroundColor: theme.accentFill, borderColor: theme.accentFill },
    cardBody: { flex: 1 },
    title: { color: theme.text, fontSize: 14, fontWeight: '600' },
    titleDone: { color: theme.textMuted, textDecorationLine: 'line-through' },
    metaRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3 },
    meta: { color: theme.textMuted, fontSize: 11, flexShrink: 1 },
    source: { color: theme.textMuted, fontSize: 10, fontStyle: 'italic', marginTop: 2 },
    cardRight: { alignItems: 'flex-end', gap: 6, marginLeft: spacing.sm },
    priorityDot: { width: 8, height: 8, borderRadius: 4 },
    amount: { color: theme.text, fontSize: 14, fontWeight: '800' },
    amountDone: { color: theme.textMuted },
  });

export default PlainList;
