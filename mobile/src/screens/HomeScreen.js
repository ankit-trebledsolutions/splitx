import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  RefreshControl,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import * as Notifications from 'expo-notifications';
import DarkScreen, { TOP_ONLY } from '../components/DarkScreen';
import NetBalanceBg from '../assets/net-balance-bg.svg';
import { fetchNotifications } from '../api/notifications.api';
import { fetchGroups } from '../api/groups.api';
import PasteInviteCard from '../components/PasteInviteCard';
import TaskEditSheet from '../components/TaskEditSheet';
import Avatar from '../components/Avatar';
import SectionHeader from '../components/SectionHeader';
import { useAuth } from '../context/AuthContext';
import { profileDefaults } from '../data/profile';
import { fetchHome } from '../api/home.api';
import { fetchMyDay } from '../api/tasks.api';
import { quickActions } from '../data/dashboard';
import { compactCredits, creditsLabel } from '../data/wallet';
import useWallet from '../hooks/useWallet';
import { usd } from '../utils/format';
import { tripFlag } from '../utils/tripFlag';
import { categoryIcon } from '../utils/expenseCategory';
import { radius, spacing, useStyles, useTheme } from '../theme';
import AppAlert from '../components/AppAlert';
import { useTour } from '../tour/TourProvider';
import { CHAPTERS } from '../tour/steps';

const EMPTY_HOME = {
  balance: { net: 0, youOwe: 0, owedToYou: 0, groupCount: 0 },
  upcomingTrips: [],
  tasks: [],
  recentExpenses: [],
};

// Shown in place of an empty Home section: an icon, a line on what goes
// there, and the one tap that fills it.
const EmptyCard = ({ icon, tint, title, body, action, onPress }) => {
  const styles = useStyles(makeStyles);
  return (
    <TouchableOpacity style={styles.emptyCard} activeOpacity={0.85} onPress={onPress}>
      <View style={[styles.emptyIcon, { backgroundColor: `${tint}1F` }]}>
        <Ionicons name={icon} size={22} color={tint} />
      </View>
      <View style={styles.emptyText}>
        <Text style={styles.emptyTitle}>{title}</Text>
        <Text style={styles.emptyBody}>{body}</Text>
      </View>
      <View style={[styles.emptyAction, { borderColor: `${tint}66` }]}>
        <Text style={[styles.emptyActionText, { color: tint }]}>{action}</Text>
      </View>
    </TouchableOpacity>
  );
};

const PRIORITY_COLOR = { high: '#F87171', med: '#F59E0B', low: '#17E695' };

// Task badges name the group the task belongs to, tinted by group type.
const GROUP_TYPE_COLOR = {
  trip: '#17E695',
  home: '#4A7DF7',
  couple: '#F472B6',
  event: '#F59E0B',
  other: '#8A97A6',
};

const balanceCaption = ({ net, groupCount }) => {
  if (!groupCount) return 'All settled up';
  const across = `overall across ${groupCount} group${groupCount === 1 ? '' : 's'}`;
  if (net > 0) return `You're owed ${across}`;
  if (net < 0) return `You owe ${across}`;
  return `You're even ${across}`;
};

const shortDate = (date, withMonth = true) =>
  date.toLocaleDateString('en-GB', withMonth ? { day: 'numeric', month: 'short' } : { day: 'numeric' });

// "2 – 10 Sep" / "28 Sep – 3 Oct" / "2 Sep"
const tripDates = (startDate, endDate) => {
  const start = new Date(startDate);
  const end = new Date(endDate);
  if (start.toDateString() === end.toDateString()) return shortDate(start);
  const sameMonth = start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear();
  return `${shortDate(start, !sameMonth)} – ${shortDate(end)}`;
};

// "Today" / "Yesterday" / "Mon" / "2 Sep"
const relativeDay = (value) => {
  const date = new Date(value);
  const startOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOf(new Date()) - startOf(date)) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days > 1 && days < 7) return date.toLocaleDateString('en-GB', { weekday: 'short' });
  return shortDate(date);
};

const taskMeta = (task) => {
  if (task.status === 'done') return 'Completed';
  if (!task.dueAt) return 'Ongoing';
  const due = new Date(task.dueAt);
  return `${due < new Date() ? 'Overdue' : 'Due'} ${shortDate(due)}`;
};

const greeting = () => {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
};

const HomeScreen = ({ navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const { user } = useAuth();
  const name = user?.name || user?.email?.split('@')[0] || profileDefaults.name;
  const [hasUnread, setHasUnread] = useState(false);
  const [home, setHome] = useState(EMPTY_HOME);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const { ready: tourReady, isDone: tourDone, start: startTour } = useTour();
  // The credits in the top row: read on every visit and kept current live.
  // Nothing is drawn until they are known (offline, or a server without wallets).
  const { wallet } = useWallet();

  // null until known; true only for someone in no group yet (shows "Paste invite").
  const [noGroups, setNoGroups] = useState(null);

  // Open tasks due today or overdue, for the My Day card. Null until known.
  const [dueToday, setDueToday] = useState(null);
  // A task card tapped opens in the task sheet.
  const [editingTask, setEditingTask] = useState(null);

  const loadHome = useCallback(async () => {
    fetchMyDay()
      .then((result) => setDueToday((Array.isArray(result) ? result : result?.tasks ?? []).filter((task) => task.status !== 'done').length))
      .catch(() => {});
    fetchGroups()
      .then((groups) => setNoGroups(groups.length === 0))
      .catch(() => {});
    try {
      setHome(await fetchHome());
      setLoaded(true);
    } catch {
      // Keep showing the last good dashboard on network hiccups.
    }
  }, []);

  // Refresh the dashboard and bell dot whenever the screen regains focus.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      loadHome();
      (async () => {
        try {
          const notifications = await fetchNotifications();
          if (active) setHasUnread(notifications.some((n) => !n.read));
        } catch {
          // Bell dot is best-effort; skip on network hiccups.
        }
      })();
      return () => {
        active = false;
      };
    }, [loadHome])
  );

  // A push arriving while the dashboard is open lights the bell and refreshes the data.
  useEffect(() => {
    const sub = Notifications.addNotificationReceivedListener(() => {
      setHasUnread(true);
      loadHome();
    });
    return () => sub.remove();
  }, [loadHome]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadHome();
    setRefreshing(false);
  };

  const { balance, upcomingTrips, tasks, recentExpenses } = home;

  // The welcome tour, once the dashboard has answered (its card tells a first
  // group from another one). Shown once per account; Profile → App tour brings
  // it back. The short pause lets the screen settle first.
  const firstName = user?.name?.split(' ')[0];
  const hasGroups = balance.groupCount > 0;
  useFocusEffect(
    useCallback(() => {
      if (!loaded || !tourReady || tourDone(CHAPTERS.WELCOME)) return undefined;
      const timer = setTimeout(
        () => startTour(CHAPTERS.WELCOME, { firstName, hasGroups }),
        600
      );
      return () => clearTimeout(timer);
    }, [loaded, tourReady, tourDone, startTour, firstName, hasGroups])
  );

  const runQuickAction = (key) => {
    if (key === 'invite-friend') navigation.navigate('InviteFriends');
    else navigation.navigate('CreateGroup');
  };

  // Opens the contribution dashboard for the most recently active group.
  const openContributions = async () => {
    try {
      const groups = await fetchGroups();
      if (!groups.length) {
        AppAlert.alert('No groups yet', 'Create or join a group to see contributions.');
        return;
      }
      navigation.navigate('Contributions', { groupId: groups[0]._id });
    } catch (err) {
      AppAlert.alert('Could not open contributions', err.message);
    }
  };

  return (
    <DarkScreen edges={TOP_ONLY}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.accentGreen} />
        }
      >
        <View style={styles.upperBg}>
          <View style={styles.topRow}>
          <TouchableOpacity
            onPress={() => navigation.navigate('Profile')}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Open your profile"
          >
            <Avatar name={name} size={44} />
          </TouchableOpacity>
          <View style={styles.topText}>
            <Text style={styles.greeting} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
              {greeting()} 👋
            </Text>
            <Text style={styles.name} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
              {name}
            </Text>
          </View>
          {wallet ? (
            <TouchableOpacity
              style={styles.credits}
              activeOpacity={0.8}
              onPress={() => navigation.navigate('Wallet')}
              accessibilityRole="button"
              accessibilityLabel={`${creditsLabel(wallet.balance)}. Open your wallet`}
            >
              <Ionicons name="wallet-outline" size={17} color={theme.accentGreen} />
              <Text style={styles.creditsText}>{compactCredits(wallet.balance)}</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            style={[styles.bell, styles.alarm]}
            activeOpacity={0.8}
            onPress={() => navigation.navigate('Reminders')}
          >
            <Ionicons name="alarm-outline" size={20} color={theme.text} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.bell}
            activeOpacity={0.8}
            onPress={() => navigation.navigate('Notifications')}
          >
            <Ionicons name="notifications-outline" size={20} color={theme.text} />
            {hasUnread && <View style={styles.bellDot} />}
          </TouchableOpacity>
        </View>

        <View style={styles.balanceCard}>
          <NetBalanceBg
            width="100%"
            height="100%"
            preserveAspectRatio="xMidYMid slice"
            style={StyleSheet.absoluteFill}
          />

          <View style={styles.balanceBody}>
            <Text style={styles.balanceLabel}>Net Balance</Text>
            <Text style={styles.balanceValue}>
              {balance.net < 0 ? '-' : ''}
              {usd(balance.net)}
            </Text>
            <Text style={styles.balanceCaption}>{balanceCaption(balance)}</Text>
          </View>

          <View style={styles.statRow}>
            <View style={styles.stat}>
              <View style={styles.statIcon}>
                <Ionicons name="trending-down" size={15} color="#F87171" />
              </View>
              <View>
                <Text style={styles.statLabel}>YOU OWE</Text>
                <Text style={styles.statValue}>{usd(balance.youOwe)}</Text>
              </View>
            </View>

            <View style={styles.statDivider} />

            <View style={styles.stat}>
              <View style={styles.statIcon}>
                <Ionicons name="trending-up" size={15} color={theme.accentGreen} />
              </View>
              <View>
                <Text style={styles.statLabel}>OWED TO YOU</Text>
                <Text style={styles.statValue}>{usd(balance.owedToYou)}</Text>
              </View>
            </View>
          </View>
        </View>

        <TouchableOpacity
          style={styles.myDayCard}
          activeOpacity={0.85}
          onPress={() => navigation.navigate('Tasks')}
          accessibilityRole="button"
          accessibilityLabel="My Day"
        >
          <View style={styles.myDayIcon}>
            <Ionicons name="sunny-outline" size={20} color={theme.accentGreen} />
          </View>
          <View style={styles.myDayBody}>
            <Text style={styles.myDayTitle}>My Day</Text>
            <Text style={styles.myDayText} numberOfLines={1}>
              {dueToday === null
                ? 'Your tasks from every group'
                : dueToday
                  ? `${dueToday} task${dueToday === 1 ? '' : 's'} to do today`
                  : 'Nothing due today'}
            </Text>
          </View>
          {dueToday ? (
            <View style={styles.myDayCount}>
              <Text style={styles.myDayCountText}>{dueToday}</Text>
            </View>
          ) : null}
          <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
        </TouchableOpacity>

        <SectionHeader title="Quick Actions" style={styles.sectionSpacing} />
        <View style={styles.actionRow}>
          {quickActions.map((action) => (
            <TouchableOpacity
              key={action.key}
              style={styles.action}
              activeOpacity={0.8}
              onPress={() => runQuickAction(action.key)}
            >
              <View
                style={[
                  styles.actionTile,
                  { backgroundColor: `${action.tint}14`, borderColor: `${action.tint}3D` },
                ]}
              >
                <Ionicons name={action.icon} size={22} color={theme.ink(action.tint)} />
              </View>
              <Text style={styles.actionLabel} numberOfLines={2}>
                {action.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <TouchableOpacity
          style={styles.contribCard}
          activeOpacity={0.85}
          onPress={openContributions}
        >
          <Ionicons name="heart-outline" size={20} color={theme.accentGreen} />
          <View style={styles.contribBody}>
            <Text style={styles.contribTitle}>View Contributions</Text>
            <Text style={styles.contribMeta}>See community giving & impact</Text>
          </View>
          <View style={styles.contribButton}>
            <Text style={styles.contribButtonText}>View</Text>
            <Ionicons name="flash" size={12} color="#04121C" />
          </View>
        </TouchableOpacity>
        </View>

        <View style={styles.lowerBg}>
          {noGroups ? <PasteInviteCard style={styles.pasteInvite} /> : null}
          <SectionHeader
          title="Upcoming Trips"
          actionLabel="Plan new"
          actionIcon="chevron-down"
          onActionPress={() => navigation.navigate('CreateGroup', { groupType: 'trip' })}
          style={styles.sectionSpacing}
        />
        {loaded && !upcomingTrips.length ? (
          <EmptyCard icon="airplane-outline" tint={theme.accentBlue} title="No trips planned yet" body="Plan a trip with your group and it shows up here." action="Plan a trip" onPress={() => navigation.navigate('CreateGroup', { groupType: 'trip' })} />
        ) : null}
        {upcomingTrips.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hList}>
          {upcomingTrips.map((trip) => (
            <TouchableOpacity
              key={trip._id}
              style={styles.tripCard}
              activeOpacity={0.85}
              onPress={() => navigation.navigate('GroupChat', { groupId: trip._id, name: trip.name })}
            >
              <Text style={styles.flag}>{tripFlag(trip.location, trip.destination?.countryCode)}</Text>
              <Text style={styles.tripName} numberOfLines={1}>
                {trip.name}
              </Text>
              <Text style={styles.tripDates}>{tripDates(trip.startDate, trip.endDate)}</Text>
              <View style={styles.tripFooter}>
                <Text style={styles.tripMeta}>
                  {trip.memberCount} member{trip.memberCount === 1 ? '' : 's'}
                </Text>
                {trip.status === 'not-started' && (
                  <View style={styles.statusChip}>
                    <Text style={styles.statusText}>Not started</Text>
                  </View>
                )}
              </View>
            </TouchableOpacity>
          ))}
        </ScrollView>
        )}

        <SectionHeader
          title="Tasks Overview"
          actionLabel="See All"
          onActionPress={() => navigation.navigate('Tasks')}
          style={styles.sectionSpacing}
        />
        {tasks.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hList}>
          {tasks.map((task) => {
            const tagColor = GROUP_TYPE_COLOR[task.group?.groupType] ?? GROUP_TYPE_COLOR.other;
            return (
              <TouchableOpacity
                key={task._id}
                style={styles.taskCard}
                activeOpacity={0.85}
                onPress={() => setEditingTask(task)}
              >
                <View style={[styles.tag, { backgroundColor: `${tagColor}22` }]}>
                  <Text style={[styles.tagText, { color: theme.ink(tagColor) }]} numberOfLines={1}>
                    {task.group?.name ?? 'Group'}
                  </Text>
                </View>
                <View style={styles.taskBody}>
                  <View style={styles.taskTextWrap}>
                    <Text style={styles.taskTitle} numberOfLines={1}>
                      {task.title}
                    </Text>
                    <Text style={styles.taskMeta}>{taskMeta(task)}</Text>
                  </View>
                  <View
                    style={[
                      styles.taskDot,
                      { backgroundColor: PRIORITY_COLOR[task.priority] ?? PRIORITY_COLOR.med },
                    ]}
                  />
                </View>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
        )}
        {loaded && !tasks.length ? (
          <EmptyCard icon="checkbox-outline" tint="#F59E0B" title="No tasks yet" body="Groceries, rent, packing lists: add tasks in any group." action="Open groups" onPress={() => navigation.navigate('Groups')} />
        ) : null}

        <SectionHeader
          title="Recent Expenses"
          actionLabel="See all"
          actionIcon="chevron-forward"
          onActionPress={() => navigation.navigate('Expenses')}
          style={styles.sectionSpacing}
        />
        {loaded && !recentExpenses.length ? (
          <EmptyCard icon="receipt-outline" tint={theme.accentGreen} title="No expenses yet" body="Add a bill in a group and Daizo splits it for you." action="Open groups" onPress={() => navigation.navigate('Groups')} />
        ) : null}
        {recentExpenses.map((expense) => (
          <TouchableOpacity
            key={expense._id}
            style={styles.expenseRow}
            activeOpacity={0.85}
            onPress={() => navigation.navigate('ExpenseDetail', { expenseId: expense._id })}
          >
            <View style={styles.expenseIcon}>
              <Ionicons name={categoryIcon(expense.category)} size={18} color={theme.text} />
            </View>
            <View style={styles.expenseBody}>
              <Text style={styles.expenseTitle} numberOfLines={1}>
                {expense.description}
              </Text>
              <Text style={styles.expenseMeta} numberOfLines={1}>
                Paid by {expense.paidByMe ? 'you' : expense.paidBy?.name ?? 'someone'} ·{' '}
                {relativeDay(expense.date)}
              </Text>
            </View>
            <View style={styles.expenseRight}>
              <Text style={styles.expenseAmount}>{usd(expense.amount)}</Text>
              {expense.settled ? (
                <Text style={styles.settled}>✓ Settled</Text>
              ) : expense.paidByMe ? (
                <Text style={styles.owed}>Owed: {usd(expense.owedToYou)}</Text>
              ) : (
                <Text style={styles.share}>Your: {usd(expense.yourShare)}</Text>
              )}
            </View>
          </TouchableOpacity>
        ))}
        </View>
      </ScrollView>

      <TaskEditSheet
        task={editingTask}
        navigation={navigation}
        onClose={() => setEditingTask(null)}
        onSaved={loadHome}
        onDeleted={loadHome}
      />
    </DarkScreen>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  myDayCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginHorizontal: spacing.md,
    marginTop: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
  },
  myDayIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: `${theme.accentGreen}1F`,
  },
  myDayBody: { flex: 1 },
  myDayTitle: { color: theme.text, fontSize: 15, fontWeight: '800' },
  myDayText: { color: theme.textMuted, fontSize: 12, marginTop: 2 },
  myDayCount: {
    minWidth: 26,
    height: 26,
    borderRadius: 13,
    paddingHorizontal: 7,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.accentFill,
  },
  myDayCountText: { color: '#04121C', fontSize: 13, fontWeight: '800' },
  pasteInvite: { marginHorizontal: spacing.lg, marginTop: spacing.lg },
  content: { paddingBottom: spacing.xl },
  upperBg: {flex: 1, backgroundColor: theme.card, paddingHorizontal: spacing.lg, paddingBottom: spacing.lg},
  lowerBg: {flex: 1, paddingHorizontal: spacing.lg},
  topRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.md },
  topText: { flex: 1, marginLeft: spacing.md },
  greeting: { color: theme.textMuted, fontSize: 13 },
  name: { color: theme.text, fontSize: 20, fontWeight: '700', marginTop: 2 },
  bell: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The reminders button, drawn like the bell and sitting just before it.
  alarm: { marginRight: spacing.sm },
  // The credit balance, a pill as tall as the buttons beside it. Opens the wallet.
  credits: {
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.card,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    marginRight: spacing.sm,
  },
  creditsText: { color: theme.text, fontSize: 14, fontWeight: '800' },
  bellDot: {
    position: 'absolute',
    top: 7,
    right: 8,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: theme.accentFill,
    borderWidth: 1.5,
    borderColor: theme.card,
  },

  balanceCard: {
    borderRadius: radius.lg + 8,
    marginTop: spacing.sm,
    overflow: 'hidden',
  },
  balanceBody: {
    alignItems: 'center',
    paddingTop: spacing.lg + 4,
    paddingBottom: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  balanceLabel: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.4,
  },
  balanceValue: { color: '#FFFFFF', fontSize: 36, fontWeight: '800', marginTop: 4 },
  balanceCaption: { color: 'rgba(255,255,255,0.8)', fontSize: 12, marginTop: 4 },

  statRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  stat: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 2 },
  statIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#0B0E12',
    alignItems: 'center',
    justifyContent: 'center',
  },
  statLabel: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  statValue: { color: '#FFFFFF', fontSize: 17, fontWeight: '800', marginTop: 1 },
  statDivider: {
    width: 1,
    alignSelf: 'stretch',
    backgroundColor: 'rgba(255,255,255,0.35)',
    marginHorizontal: spacing.md,
  },

  sectionSpacing: { marginTop: spacing.lg },

  actionRow: { flexDirection: 'row', gap: spacing.sm },
  action: { flex: 1, alignItems: 'center' },
  actionTile: {
    width: 58,
    height: 58,
    borderRadius: radius.lg + 2,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm,
  },
  actionLabel: { color: theme.textMuted, fontSize: 10, fontWeight: '600', textAlign: 'center' },

  contribCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 2,
    backgroundColor: theme.card2,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg + 4,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 4,
    marginTop: spacing.md,
  },
  contribBody: { flex: 1 },
  contribTitle: { color: theme.text, fontSize: 13, fontWeight: '700' },
  contribMeta: { color: theme.textMuted, fontSize: 10, marginTop: 1 },
  contribButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: theme.accentFill,
    borderRadius: 16,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm - 1,
  },
  contribButtonText: { color: '#04121C', fontSize: 12, fontWeight: '800' },

  hList: { gap: spacing.sm, paddingRight: spacing.lg },
  tripCard: {
    width: 190,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  empty: { color: theme.textMuted, fontSize: 12, marginBottom: spacing.sm },
  emptyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.card,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  emptyIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  emptyText: { flex: 1, marginHorizontal: spacing.md },
  emptyTitle: { color: theme.text, fontSize: 14, fontWeight: '700' },
  emptyBody: { color: theme.textMuted, fontSize: 12, marginTop: 2, lineHeight: 16 },
  emptyAction: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
  emptyActionText: { fontSize: 12, fontWeight: '700' },
  flag: { fontSize: 20 },
  tripName: { color: theme.text, fontSize: 15, fontWeight: '700', marginTop: spacing.sm },
  tripDates: { color: theme.textMuted, fontSize: 12, marginTop: 2 },
  tripFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.md,
  },
  tripMeta: { color: theme.textMuted, fontSize: 11 },
  statusChip: {
    backgroundColor: theme.overlay,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  statusText: { color: theme.textMuted, fontSize: 10, fontWeight: '600' },

  taskCard: {
    width: 190,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  tag: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  tagText: { fontSize: 10, fontWeight: '700' },
  taskBody: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.sm },
  taskTextWrap: { flex: 1 },
  taskTitle: { color: theme.text, fontSize: 14, fontWeight: '600' },
  taskMeta: { color: theme.textMuted, fontSize: 11, marginTop: 2 },
  taskDot: { width: 10, height: 10, borderRadius: 5, marginLeft: spacing.sm },

  expenseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  expenseIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: theme.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
  },
  expenseBody: { flex: 1 },
  expenseTitle: { color: theme.text, fontSize: 14, fontWeight: '600' },
  expenseMeta: { color: theme.textMuted, fontSize: 11, marginTop: 2 },
  expenseRight: { alignItems: 'flex-end' },
  expenseAmount: { color: theme.text, fontSize: 15, fontWeight: '700' },
  settled: { color: theme.accentGreen, fontSize: 11, marginTop: 2 },
  owed: { color: theme.accentGreen, fontSize: 11, marginTop: 2 },
  share: { color: theme.danger, fontSize: 11, marginTop: 2 },
});

export default HomeScreen;
