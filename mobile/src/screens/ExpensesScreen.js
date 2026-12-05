import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  SectionList,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import DarkScreen, { TOP_ONLY } from '../components/DarkScreen';
import Avatar from '../components/Avatar';
import { useAuth } from '../context/AuthContext';
import { fetchGroups, fetchExpensePage } from '../api/groups.api';
import { radius, spacing, useStyles, useTheme } from '../theme';
import { usd, formatDate } from '../utils/format';

// The latest few of each group. Its header shows the group's whole total and
// opens the group's Expenses tab, which has the rest.
const PER_GROUP = 20;

// Bottom-tab Expenses: every expense across all your groups. Tapping a group
// header opens that group's Expenses tab; tapping a row opens the expense.
const ExpensesScreen = ({ navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const { user } = useAuth();
  const currentUserId = user?._id;
  const [sections, setSections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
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
  }, []);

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

  if (loading) {
    return (
      <DarkScreen edges={TOP_ONLY}>
        <View style={styles.loading}>
          <ActivityIndicator color={theme.accentGreen} />
        </View>
      </DarkScreen>
    );
  }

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
      <Text style={styles.title}>Expenses</Text>
      <SectionList
        sections={sections}
        keyExtractor={(item) => item._id}
        renderItem={renderExpense}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.accentGreen} />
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
        ListEmptyComponent={
          <Text style={styles.empty}>
            No expenses yet — open a group and add the first one.
          </Text>
        }
      />
    </DarkScreen>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  title: {
    color: theme.text,
    fontSize: 24,
    fontWeight: '800',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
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
