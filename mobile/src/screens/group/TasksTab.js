import React, { useMemo } from 'react';
import { View, Text, ActivityIndicator, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import GroceryList from './tasks/GroceryList';
import ChoresList from './tasks/ChoresList';
import PackingList from './tasks/PackingList';
import WorkBoard from './tasks/WorkBoard';
import PlainList from './tasks/PlainList';
import { Ionicons } from '@expo/vector-icons';
import { SegmentedTabs, tasksLook } from '../../components/tasksUi';
import { listLayout, listMeta, listOf, tabsFor, tripCountdown } from '../../utils/taskLists';
import { useStyles, useTheme } from '../../theme';

const EMPTY_TEXT = {
  repair: 'Leaking tap? Add it here.',
  on_trip: 'Nothing here yet. Add what you want to do once you are there.',
  bill: 'No bills yet. Tap + Bill to add rent, electricity or Wi-Fi.',
  todo: 'No tasks yet. Mention something like “don’t forget to book tickets” in chat and Daizo will offer to add it.',
};

/**
 * A group's Tasks tab, drawn as in the Tasks concept. A trip opens with its
 * countdown card; the group's lists are a segmented bar (none when it has
 * just one); and each list is drawn the way that suits it: a shopping list,
 * the week's chores, a checklist, a packing list, or a board.
 *
 *   list / onListChange   which tab is showing; the parent owns it so the add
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
  onAtShop,
  onSplitBill,
}) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const look = tasksLook(theme);
  const tabs = useMemo(() => tabsFor(group, tasks), [group, tasks]);
  const active = tabs.includes(list) ? list : tabs[0];
  const shown = useMemo(() => tasks.filter((task) => listOf(task) === active), [tasks, active]);
  const countdown = group?.groupType === 'trip' ? tripCountdown(group.startDate, group.totalDays) : null;
  const bookings = useMemo(() => tasks.filter((task) => listOf(task) === 'before_trip'), [tasks]);
  // Shared things nobody has packed yet, shown under "Before we go" too.
  const toBring = useMemo(
    () =>
      active === 'before_trip'
        ? tasks.filter((task) => listOf(task) === 'packing' && task.section === 'shared' && task.status !== 'done')
        : [],
    [tasks, active]
  );

  if (loading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={look.green} />
      </View>
    );
  }

  const layout = listLayout(active);
  const shared = { tasks: shown, currentUserId, onToggle, onOpenTask };

  return (
    <View style={styles.fill}>
      {countdown ? (
        <LinearGradient
          colors={theme.isDark ? ['#101C36', '#0E2B27'] : ['#DBEAFE', '#DCFCE7']}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={styles.countdown}
        >
          {countdown.big ? <Text style={styles.countdownBig}>{countdown.big}</Text> : null}
          <View style={styles.countdownBody}>
            <Text style={styles.countdownLabel} numberOfLines={1}>
              {countdown.label}
            </Text>
            {bookings.length ? (
              <Text style={styles.countdownSub} numberOfLines={1}>
                {bookings.filter((task) => task.status === 'done').length} of {bookings.length} bookings done
              </Text>
            ) : null}
          </View>
          <Ionicons name="airplane-outline" size={24} color={look.green} />
        </LinearGradient>
      ) : null}

      {tabs.length > 1 ? (
        <SegmentedTabs
          style={styles.tabs}
          items={tabs.map((key) => ({ key, label: listMeta(key).label, icon: listMeta(key).icon }))}
          value={active}
          onChange={onListChange}
        />
      ) : null}

      <View style={styles.fill}>
        {layout === 'grocery' ? (
          <GroceryList {...shared} onQuickAdd={onQuickAdd} onAtShop={onAtShop} onSplitBill={onSplitBill} />
        ) : null}
        {layout === 'chores' ? <ChoresList {...shared} members={group?.members ?? []} /> : null}
        {layout === 'packing' ? <PackingList {...shared} onClaim={onClaim} /> : null}
        {layout === 'board' ? <WorkBoard {...shared} onMove={onMove} /> : null}
        {layout === 'plain' ? (
          <PlainList
            {...shared}
            emptyText={EMPTY_TEXT[active] ?? 'Nothing here yet. Tap + Task to add the first one.'}
            extra={toBring.length ? { title: 'Packing · Shared things', tasks: toBring, onClaim } : null}
          />
        ) : null}
      </View>
    </View>
  );
};

const makeStyles = (theme) => {
  const look = tasksLook(theme);
  return StyleSheet.create({
    fill: { flex: 1 },
    loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    countdown: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      marginHorizontal: 20,
      marginTop: 10,
      paddingHorizontal: 18,
      paddingVertical: 14,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: look.cardBorder,
    },
    countdownBig: { color: theme.text, fontSize: 38, fontWeight: '800', letterSpacing: -1 },
    countdownBody: { flex: 1 },
    countdownLabel: { color: theme.text, fontSize: 18, fontWeight: '800' },
    countdownSub: { color: theme.textMuted, fontSize: 14, marginTop: 2 },
    countdownEmoji: { fontSize: 26 },
    tabs: { marginHorizontal: 20, marginTop: 12 },
  });
};

export default TasksTab;
