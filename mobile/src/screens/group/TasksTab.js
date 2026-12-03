import React, { useMemo } from 'react';
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import GroceryList from './tasks/GroceryList';
import PackingList from './tasks/PackingList';
import WorkBoard from './tasks/WorkBoard';
import PlainList from './tasks/PlainList';
import { listLayout, listMeta, listOf, tabsFor, tripCountdown } from '../../utils/taskLists';
import { radius, spacing, useStyles, useTheme } from '../../theme';

const EMPTY_TEXT = {
  repair: 'Leaking tap? Add it here.',
  on_trip: 'Nothing here yet. Add what you want to do once you are there.',
  bill: 'No bills yet. Tap + to add rent, electricity or Wi-Fi.',
  chore: 'No chores yet. Tap + to add the first one.',
  todo: 'No tasks yet — mention something like “don\'t forget to book tickets” in chat and Daizo will offer to add it.',
};

/**
 * A group's Tasks tab. The group's lists are tabs along the top (none when it
 * has just one), and each list is drawn the way that suits it: a shopping
 * list, a packing list, a board, or the plain Today / Upcoming / Completed.
 *
 *   list / onListChange   which tab is showing; the parent owns it so the +
 *                         button adds to the list on screen
 */
const TasksTab = ({
  group,
  tasks,
  loading,
  currentUserId,
  list,
  onListChange,
  onToggle,
  onOpenTask,
  onClaim,
  onMove,
  onQuickAdd,
}) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const tabs = useMemo(() => tabsFor(group, tasks), [group, tasks]);
  const active = tabs.includes(list) ? list : tabs[0];
  const shown = useMemo(() => tasks.filter((task) => listOf(task) === active), [tasks, active]);
  const countdown = group?.groupType === 'trip' ? tripCountdown(group.startDate, group.totalDays) : null;

  if (loading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={theme.accentGreen} />
      </View>
    );
  }

  const layout = listLayout(active);
  const shared = { tasks: shown, currentUserId, onToggle, onOpenTask };

  return (
    <View style={styles.fill}>
      {countdown ? (
        <View style={styles.countdown}>
          <Ionicons name="airplane" size={16} color={theme.accentGreen} />
          <Text style={styles.countdownText}>{countdown}</Text>
        </View>
      ) : null}

      {tabs.length > 1 ? (
        <View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
            {tabs.map((key) => {
              const meta = listMeta(key);
              const on = key === active;
              const open = tasks.filter((task) => listOf(task) === key && task.status !== 'done').length;
              return (
                <TouchableOpacity
                  key={key}
                  style={[styles.tab, on && styles.tabOn]}
                  activeOpacity={0.8}
                  onPress={() => onListChange?.(key)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${meta.label}, ${open} open`}
                >
                  <Ionicons name={meta.icon} size={15} color={on ? '#04121C' : theme.textMuted} />
                  <Text style={[styles.tabText, on && styles.tabTextOn]}>{meta.label}</Text>
                  {open ? (
                    <View style={[styles.tabCount, on && styles.tabCountOn]}>
                      <Text style={[styles.tabCountText, on && styles.tabTextOn]}>{open}</Text>
                    </View>
                  ) : null}
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      <View style={styles.fill}>
        {layout === 'grocery' ? <GroceryList {...shared} onQuickAdd={onQuickAdd} /> : null}
        {layout === 'packing' ? <PackingList {...shared} onClaim={onClaim} /> : null}
        {layout === 'board' ? <WorkBoard {...shared} onMove={onMove} /> : null}
        {layout === 'plain' ? (
          <PlainList {...shared} emptyText={EMPTY_TEXT[active] ?? 'Nothing here yet. Tap + to add the first one.'} />
        ) : null}
      </View>
    </View>
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    fill: { flex: 1 },
    loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    countdown: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginHorizontal: spacing.md,
      marginTop: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm + 2,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: `${theme.accentGreen}55`,
      backgroundColor: `${theme.accentGreen}14`,
    },
    countdownText: { color: theme.text, fontSize: 15, fontWeight: '800' },
    tabs: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, gap: spacing.sm },
    tab: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    tabOn: { backgroundColor: theme.accentFill, borderColor: theme.accentFill },
    tabText: { color: theme.textMuted, fontSize: 13, fontWeight: '700' },
    tabTextOn: { color: '#04121C' },
    tabCount: { backgroundColor: theme.overlay, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 1 },
    tabCountOn: { backgroundColor: 'rgba(4,18,28,0.14)' },
    tabCountText: { color: theme.textMuted, fontSize: 11, fontWeight: '800' },
  });

export default TasksTab;
