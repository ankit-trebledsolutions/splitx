import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  SectionList,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  StyleSheet,
  Animated,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import DarkScreen, { TOP_ONLY } from '../components/DarkScreen';
import CollapsingHeader, { useCollapsingHeader } from '../components/CollapsingHeader';
import Avatar from '../components/Avatar';
import MySpendingView from '../components/MySpendingView';
import WhoIsThisForSheet from '../components/WhoIsThisForSheet';
import { EmojiButton } from '../components/spendingUi';
import { SegmentedTabs, tasksLook } from '../components/tasksUi';
import { currentMonth } from '../utils/spending';
import { useAuth } from '../context/AuthContext';
import { fetchGroups, fetchExpensePage } from '../api/groups.api';
import { radius, spacing, useStyles, useTheme } from '../theme';
import { usd, formatDate } from '../utils/format';
import CountUpAmount from '../components/CountUpAmount';
import useSavedTotals from '../hooks/useSavedTotals';

// The latest few of each group. Its header shows the group's whole total and
// opens the group's Expenses tab, which has the rest.
const PER_GROUP = 20;

// What you owe and are owed across every group (each group's Balances card).
const sumBalances = (groups) =>
  groups.reduce(
    (sum, group) => ({
      owe: sum.owe + (group.balance?.youOwe ?? 0),
      get: sum.get + (group.balance?.owedToYou ?? 0),
      count: sum.count + 1,
    }),
    { owe: 0, get: 0, count: 0 }
  );

const TABS = [
  { key: 'mine', label: 'My spending', emoji: '\u{1F4B0}' },
  { key: 'groups', label: 'Group expenses', emoji: '\u{1F465}' },
];

// Bottom-tab Expenses, in two tabs (Just me module, design screens 2 and 3):
// My spending, which opens first, and Group expenses: every expense across
// all your groups, as before, with what you owe and are owed on top. Tapping
// a group header opens that group's Expenses tab; tapping a row opens the
// expense. "+ Add" asks who it is for: just me, or one of the groups.
// A push or link can open it on a tab and month: { tab: 'mine' | 'groups', month }.
const ExpensesScreen = ({ navigation, route }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const look = tasksLook(theme);
  const { user } = useAuth();
  const currentUserId = user?._id;
  const [tab, setTab] = useState(route?.params?.tab === 'groups' ? 'groups' : 'mine');
  const [month, setMonth] = useState(route?.params?.month ?? currentMonth());
  const [groups, setGroups] = useState([]);
  const [adding, setAdding] = useState(false);
  const [sections, setSections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  // You owe / You get from last time, shown at once until the groups arrive.
  const [savedTotals, saveTotals] = useSavedTotals('expenses.groupTotals');
  const [groupsReady, setGroupsReady] = useState(false);
  const header = useCollapsingHeader();
  // Each tab is its own list and starts at the top, title showing.
  const pickTab = (key) => {
    header.reset();
    setTab(key);
  };

  // Opened again from a push ("November spending") or a Home card: go there.
  useEffect(() => {
    const params = route?.params;
    if (!params?.tab && !params?.month) return;
    if (params.tab) setTab(params.tab === 'groups' ? 'groups' : 'mine');
    if (params.month) setMonth(params.month);
    navigation.setParams({ tab: undefined, month: undefined });
  }, [route?.params?.tab, route?.params?.month, navigation]);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    []
  );

  // Read on every visit, and again when the list is pulled down.
  const load = useCallback(async () => {
    try {
      const groups = await fetchGroups();
      if (mounted.current) {
        setGroups(groups);
        setGroupsReady(true);
        saveTotals(sumBalances(groups));
      }
      const perGroup = await Promise.all(
        groups.map(async (group) => ({
          group,
          page: await fetchExpensePage(group._id, { limit: PER_GROUP }).catch(() => null),
        }))
      );
      if (!mounted.current) return;
      setSections(
        perGroup
          .filter(({ page }) => page?.expenses.length)
          .map(({ group, page }) => ({
            group,
            title: group.name,
            data: page.expenses,
            hasMore: page.hasMore,
            // A server from before paging sends the whole list and no totals.
            total: page.totals?.spent ?? page.expenses.reduce((sum, e) => sum + e.amount, 0),
          }))
      );
    } catch {
      // Keep whatever was last shown; pulling down tries again.
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [saveTotals]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    if (mounted.current) setRefreshing(false);
  };

  // "+ Add": just me opens the personal form; a group, that group's Add Expense as today.
  const addFor = (group) => {
    setAdding(false);
    if (!group) navigation.navigate('AddPersonalExpense');
    else navigation.navigate('AddExpense', { groupId: group._id, members: group.members ?? [] });
  };

  const totals = groupsReady || !savedTotals ? sumBalances(groups) : savedTotals;
  // With totals saved from last time the list opens at once, a spinner where
  // the expenses go until they arrive.
  const waiting = loading && !(savedTotals?.count > 0);

  const renderExpense = ({ item }) => {
    const mine = item.splits?.find((s) => (s.user?._id ?? s.user) === currentUserId);
    const paidByMe = (item.paidBy?._id ?? item.paidBy) === currentUserId;

    return (
      <TouchableOpacity
        style={styles.row}
        activeOpacity={0.85}
        onPress={() => navigation.navigate('ExpenseDetail', { expenseId: item._id })}
      >
        <View style={styles.rowIcon}>
          <Ionicons name="receipt-outline" size={17} color={theme.text} />
        </View>
        <View style={styles.rowBody}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {item.description}
          </Text>
          <Text style={styles.rowMeta}>
            Paid by {paidByMe ? 'you' : item.paidBy?.name ?? 'someone'} ·{' '}
            {formatDate(item.date ?? item.createdAt)}
          </Text>
        </View>
        <View style={styles.rowRight}>
          <Text style={styles.rowAmount}>{usd(item.amount)}</Text>
          {mine && !paidByMe ? (
            <Text style={mine.settled ? styles.settled : styles.share}>
              {mine.settled ? '✓ Settled' : `Your: ${usd(mine.amount)}`}
            </Text>
          ) : null}
        </View>
      </TouchableOpacity>
    );
  };

  const openGroupExpenses = (group) =>
    navigation.navigate('GroupChat', { groupId: group._id, initialTab: 'expenses' });

  return (
    <DarkScreen edges={TOP_ONLY}>
      {/* The title scrolls away with the list; the two tabs stay pinned. */}
      <View style={styles.flex}>
      {tab === 'mine' ? (
        <MySpendingView
          month={month}
          onMonth={setMonth}
          onAdd={() => setAdding(true)}
          navigation={navigation}
          onScroll={header.onScroll}
          padTop={header.padTop}
        />
      ) : waiting ? (
        <View style={styles.loading}>
          <ActivityIndicator color={theme.accentGreen} />
        </View>
      ) : (
      <Animated.SectionList
        sections={sections}
        keyExtractor={(item) => item._id}
        renderItem={renderExpense}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={[styles.list, { paddingTop: header.padTop }]}
        showsVerticalScrollIndicator={false}
        onScroll={header.onScroll}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={theme.accentGreen}
            progressViewOffset={header.padTop}
          />
        }
        renderSectionFooter={({ section }) =>
          section.hasMore ? (
            <TouchableOpacity
              style={styles.seeAll}
              activeOpacity={0.8}
              onPress={() => openGroupExpenses(section.group)}
            >
              <Text style={styles.seeAllText}>See all in {section.title}</Text>
              <Ionicons name="chevron-forward" size={13} color={theme.accentGreen} />
            </TouchableOpacity>
          ) : null
        }
        renderSectionHeader={({ section }) => (
          <TouchableOpacity
            style={styles.sectionHeader}
            activeOpacity={0.8}
            onPress={() => openGroupExpenses(section.group)}
          >
            <Avatar name={section.group.name} size={26} />
            <Text style={styles.sectionTitle} numberOfLines={1}>
              {section.title}
            </Text>
            <Text style={styles.sectionTotal}>{usd(section.total)}</Text>
            <Ionicons name="chevron-forward" size={14} color={theme.textMuted} />
          </TouchableOpacity>
        )}
        ListHeaderComponent={
          totals.count ? (
            <View style={styles.totals}>
              <View style={styles.total}>
                <Text style={styles.totalLabel}>YOU OWE</Text>
                <CountUpAmount value={totals.owe} id="expenses.owe" style={[styles.totalValue, { color: look.orange }]} />
              </View>
              <View style={styles.total}>
                <Text style={styles.totalLabel}>YOU GET</Text>
                <CountUpAmount value={totals.get} id="expenses.get" style={[styles.totalValue, { color: look.green }]} />
              </View>
            </View>
          ) : null
        }
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator color={theme.accentGreen} style={styles.listSpinner} />
          ) : (
            <Text style={styles.empty}>
              No expenses yet — open a group and add the first one.
            </Text>
          )
        }
      />
      )}
      <CollapsingHeader
        header={header}
        background={theme.background}
        top={
          <View style={styles.titleRow}>
            <Text style={styles.title}>Expenses</Text>
            {tab === 'mine' ? (
              <EmojiButton emoji={'\u{1F3AF}'} label="Budgets" onPress={() => navigation.navigate('Budgets')} />
            ) : null}
          </View>
        }
        sticky={<SegmentedTabs items={TABS} value={tab} onChange={pickTab} style={styles.tabs} />}
      />
      </View>

      <WhoIsThisForSheet
        visible={adding}
        kind="expense"
        groups={groups}
        onClose={() => setAdding(false)}
        onJustMe={() => addFor(null)}
        onGroup={addFor}
      />
    </DarkScreen>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  flex: { flex: 1 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  listSpinner: { marginTop: spacing.xl },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: spacing.md,
    paddingBottom: 12,
    minHeight: 64,
  },
  title: { color: theme.text, fontSize: 24, fontWeight: '800' },
  tabs: { marginHorizontal: 20, marginBottom: 12 },
  totals: { flexDirection: 'row', gap: 12, marginTop: spacing.sm, marginBottom: spacing.sm },
  total: {
    flex: 1,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  totalLabel: { color: theme.textMuted, fontSize: 11, fontWeight: '800', letterSpacing: 1.4 },
  totalValue: { fontSize: 18, fontWeight: '800', marginTop: 3 },
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl },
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
    gap: spacing.sm,
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  sectionTitle: { flex: 1, color: theme.text, fontSize: 14, fontWeight: '700' },
  sectionTotal: { color: theme.accentGreen, fontSize: 13, fontWeight: '800' },
  seeAll: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: spacing.sm,
  },
  seeAllText: { color: theme.accentGreen, fontSize: 12, fontWeight: '700' },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: theme.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
  },
  rowBody: { flex: 1, marginRight: spacing.sm },
  rowTitle: { color: theme.text, fontSize: 14, fontWeight: '600' },
  rowMeta: { color: theme.textMuted, fontSize: 11, marginTop: 2 },
  rowRight: { alignItems: 'flex-end' },
  rowAmount: { color: theme.text, fontSize: 15, fontWeight: '700' },
  settled: { color: theme.accentGreen, fontSize: 11, marginTop: 2 },
  share: { color: theme.danger, fontSize: 11, marginTop: 2 },
});

export default ExpensesScreen;
