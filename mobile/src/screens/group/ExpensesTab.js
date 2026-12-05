import React, { useMemo, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, ActivityIndicator, RefreshControl, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Avatar from '../../components/Avatar';
import MemberAvatars from '../../components/MemberAvatars';
import StatTile from '../../components/StatTile';
import { radius, spacing, useStyles, useTheme } from '../../theme';
import { usd, formatDate } from '../../utils/format';
import { categoryIcon } from '../../utils/expenseCategory';

const CATEGORY_LABEL = {
  general: 'General',
  food: 'Food',
  stay: 'Stay',
  travel: 'Travel',
  fun: 'Fun',
  shopping: 'Shopping',
  transport: 'Travel',
  housing: 'Stay',
  entertainment: 'Fun',
  utilities: 'Bills',
  other: 'Other',
};

const idOf = (person) => person?._id ?? person;
const OWE_COLOR = '#F5883C';

/**
 * Who owes whom in the group (`totals.debts`, from the server, as the group's
 * Simplify debts setting shows it). The current user's own debts come first,
 * each with a button: "Settle up" records that they paid, "Received" that
 * they were paid. Everyone else's debts sit behind a toggle. Nothing here is a
 * transfer of money: people pay each other however they like, and this only
 * records it.
 */
const BalancesCard = ({ debts, simplified, currentUserId, onSettle, settling }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const [showAll, setShowAll] = useState(false);
  const mine = debts.filter((d) => idOf(d.from) === currentUserId || idOf(d.to) === currentUserId);
  const others = debts.filter((d) => !mine.includes(d));

  return (
    <View style={styles.balanceCard}>
      <View style={styles.balanceHead}>
        <Text style={styles.balanceTitle}>Balances</Text>
        {simplified ? (
          <View style={styles.simplifiedChip}>
            <Ionicons name="git-merge-outline" size={11} color={theme.accentGreen} />
            <Text style={styles.simplifiedText}>Simplified</Text>
          </View>
        ) : null}
      </View>

      {mine.length === 0 ? (
        <Text style={styles.balanceEmpty}>
          {debts.length ? 'You are settled up in this group.' : 'Everyone is settled up.'}
        </Text>
      ) : (
        mine.map((debt) => {
          const iOwe = idOf(debt.from) === currentUserId;
          const other = iOwe ? debt.to : debt.from;
          return (
            <View key={`${idOf(debt.from)}-${idOf(debt.to)}`} style={styles.debtRow}>
              <Avatar name={other?.name} size={30} solid />
              <View style={styles.debtText}>
                <Text style={styles.debtLine} numberOfLines={1}>
                  {iOwe ? `You owe ${other?.name}` : `${other?.name} owes you`}
                </Text>
                <Text style={[styles.debtAmount, { color: iOwe ? OWE_COLOR : theme.accentGreen }]}>
                  {usd(debt.amount)}
                </Text>
              </View>
              <TouchableOpacity
                style={[styles.settleButton, iOwe ? styles.settlePay : styles.settleReceive]}
                activeOpacity={0.8}
                disabled={settling}
                onPress={() => onSettle?.(debt)}
              >
                <Text style={[styles.settleText, !iOwe && { color: theme.accentGreen }]}>
                  {iOwe ? 'Settle up' : 'Received'}
                </Text>
              </TouchableOpacity>
            </View>
          );
        })
      )}

      {others.length ? (
        <>
          <TouchableOpacity style={styles.othersToggle} activeOpacity={0.7} onPress={() => setShowAll((v) => !v)}>
            <Text style={styles.othersToggleText}>
              {showAll ? 'Hide' : 'Show'} everyone else's balances ({others.length})
            </Text>
            <Ionicons name={showAll ? 'chevron-up' : 'chevron-down'} size={14} color={theme.textMuted} />
          </TouchableOpacity>
          {showAll
            ? others.map((debt) => (
                <View key={`${idOf(debt.from)}-${idOf(debt.to)}`} style={styles.otherRow}>
                  <Text style={styles.otherLine} numberOfLines={1}>
                    {debt.from?.name} owes {debt.to?.name}
                  </Text>
                  <Text style={styles.otherAmount}>{usd(debt.amount)}</Text>
                </View>
              ))
            : null}
        </>
      ) : null}
    </View>
  );
};

// `totals` are the server's sums over the whole group, since `expenses` may be
// only the pages loaded so far. A server from before paging sends none, and
// the whole list instead, so they are added up here.
const ExpensesTab = ({
  expenses,
  totals: serverTotals,
  hasMore,
  loadingMore,
  onLoadMore,
  loading,
  currentUserId,
  onOpenExpense,
  onSettle,
  settling,
  refreshing,
  onRefresh,
}) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const totals = useMemo(() => {
    if (serverTotals) return serverTotals;
    let spent = 0;
    let youOwe = 0;
    let owedYou = 0;

    for (const expense of expenses) {
      spent += expense.amount;
      const payerId = expense.paidBy?._id ?? expense.paidBy;
      const iPaid = payerId === currentUserId;

      for (const split of expense.splits ?? []) {
        if (split.settled) continue;
        const splitUserId = split.user?._id ?? split.user;
        if (iPaid && splitUserId !== currentUserId) owedYou += split.amount;
        if (!iPaid && splitUserId === currentUserId) youOwe += split.amount;
      }
    }

    return { spent, youOwe, owedYou };
  }, [serverTotals, expenses, currentUserId]);

  const renderExpense = ({ item }) => {
    const payer = item.paidBy;
    const iPaid = (payer?._id ?? payer) === currentUserId;
    const mySplit = item.splits?.find((s) => (s.user?._id ?? s.user) === currentUserId);
    const perHead = item.splits?.length ? item.amount / item.splits.length : 0;
    const isEqual = item.splits?.every((s) => Math.abs(s.amount - perHead) < 0.01);
    // "Settled" here means nothing is outstanding for me on this expense.
    const settled = iPaid
      ? (item.splits ?? []).every((s) => s.settled || (s.user?._id ?? s.user) === currentUserId)
      : !mySplit || mySplit.settled;

    return (
      <TouchableOpacity
        style={styles.card}
        activeOpacity={0.85}
        onPress={() => onOpenExpense?.(item)}
      >
        <View style={styles.cardTop}>
          <View style={styles.categoryIcon}>
            <Ionicons
              name={categoryIcon(item.category)}
              size={17}
              color={theme.text}
            />
          </View>

          <View style={styles.cardHead}>
            <View style={styles.titleRow}>
              <Text style={styles.title} numberOfLines={1}>
                {item.description}
              </Text>
              <View style={styles.categoryChip}>
                <Text style={styles.categoryText}>
                  {CATEGORY_LABEL[item.category] ?? 'General'}
                </Text>
              </View>
            </View>
            <Text style={styles.date}>{formatDate(item.date)}</Text>
          </View>

          <View style={styles.amountColumn}>
            <Text style={styles.amount}>{usd(item.amount)}</Text>
            {settled ? (
              <Text style={styles.settled}>✓ Settled</Text>
            ) : (
              <Text style={styles.owed}>
                {iPaid ? 'You are owed' : `Your share ${usd(mySplit?.amount ?? 0)}`}
              </Text>
            )}
          </View>
        </View>

        <View style={styles.cardBottom}>
          <View style={styles.payerBlock}>
            <Avatar name={payer?.name} size={22} solid />
            <View style={styles.payerText}>
              <Text style={styles.payerLabel}>PAID BY</Text>
              <Text style={styles.payerName}>{iPaid ? 'You' : payer?.name}</Text>
            </View>
          </View>

          <View style={styles.splitBlock}>
            <Text style={styles.payerLabel}>SPLIT BETWEEN</Text>
            <MemberAvatars users={(item.splits ?? []).map((s) => s.user)} size={20} max={5} />
            <Text style={styles.splitNote}>
              {item.splits?.length ?? 0} people
              {isEqual ? ` · ${usd(perHead)} each` : ' · custom'}
            </Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  if (loading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={theme.accentGreen} />
      </View>
    );
  }

  return (
    <FlatList
      data={expenses}
      keyExtractor={(item) => item._id}
      renderItem={renderExpense}
      contentContainerStyle={styles.list}
      showsVerticalScrollIndicator={false}
      onEndReached={hasMore ? onLoadMore : undefined}
      onEndReachedThreshold={0.5}
      refreshControl={
        onRefresh ? (
          <RefreshControl refreshing={Boolean(refreshing)} onRefresh={onRefresh} tintColor={theme.accentGreen} />
        ) : undefined
      }
      ListFooterComponent={
        loadingMore ? <ActivityIndicator color={theme.accentGreen} style={styles.more} /> : null
      }
      ListHeaderComponent={
        <View>
          <View style={styles.statRow}>
            <StatTile value={usd(totals.spent)} label="Total Spent" />
            <StatTile value={usd(totals.youOwe)} label="You Owe" color={OWE_COLOR} />
            <StatTile value={usd(totals.owedYou)} label="Owed You" color={theme.accentGreen} />
          </View>
          {/* A server from before Simplify debts sends no debts: no card. */}
          {Array.isArray(totals.debts) ? (
            <BalancesCard
              debts={totals.debts}
              simplified={Boolean(totals.simplifyDebts)}
              currentUserId={currentUserId}
              onSettle={onSettle}
              settling={settling}
            />
          ) : null}
          <Text style={styles.sectionLabel}>All Expenses</Text>
        </View>
      }
      ListEmptyComponent={
        <Text style={styles.empty}>No expenses yet — tap + to add the first one.</Text>
      }
    />
  );
};

const makeStyles = (theme) => StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { paddingHorizontal: spacing.md, paddingBottom: 100 },
  more: { marginVertical: spacing.md },
  statRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  sectionLabel: {
    color: theme.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  empty: { color: theme.textMuted, fontSize: 13, textAlign: 'center', marginTop: spacing.xl },

  balanceCard: {
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  balanceHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  balanceTitle: {
    color: theme.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  simplifiedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: theme.overlay,
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  simplifiedText: { color: theme.accentGreen, fontSize: 10, fontWeight: '700' },
  balanceEmpty: { color: theme.textMuted, fontSize: 13, marginTop: spacing.sm },
  debtRow: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.sm + 2, gap: spacing.sm },
  debtText: { flex: 1 },
  debtLine: { color: theme.text, fontSize: 14, fontWeight: '600' },
  debtAmount: { fontSize: 14, fontWeight: '800', marginTop: 1 },
  settleButton: { borderRadius: 16, paddingHorizontal: 12, paddingVertical: 7 },
  settlePay: { backgroundColor: OWE_COLOR },
  settleReceive: { borderWidth: 1, borderColor: theme.accentGreen },
  settleText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  othersToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.md,
    paddingTop: spacing.sm + 2,
    borderTopWidth: 1,
    borderTopColor: theme.border,
  },
  othersToggleText: { color: theme.textMuted, fontSize: 12, fontWeight: '600' },
  otherRow: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.sm, gap: spacing.sm },
  otherLine: { flex: 1, color: theme.text, fontSize: 13 },
  otherAmount: { color: theme.text, fontSize: 13, fontWeight: '700' },

  card: {
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start' },
  categoryIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: theme.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.sm + 2,
  },
  cardHead: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { color: theme.text, fontSize: 15, fontWeight: '700', flexShrink: 1 },
  categoryChip: {
    backgroundColor: theme.overlay,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  categoryText: { color: theme.textMuted, fontSize: 9, fontWeight: '700' },
  date: { color: theme.textMuted, fontSize: 11, marginTop: 3 },
  amountColumn: { alignItems: 'flex-end' },
  amount: { color: theme.text, fontSize: 16, fontWeight: '800' },
  settled: { color: theme.accentGreen, fontSize: 10, marginTop: 3 },
  owed: { color: theme.danger, fontSize: 10, marginTop: 3 },

  cardBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.md,
    paddingTop: spacing.sm + 2,
    borderTopWidth: 1,
    borderTopColor: theme.border,
    gap: spacing.md,
  },
  payerBlock: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  payerText: {},
  payerLabel: { color: theme.textMuted, fontSize: 8, fontWeight: '800', letterSpacing: 0.6 },
  payerName: { color: theme.text, fontSize: 12, fontWeight: '600' },
  splitBlock: { flex: 1, alignItems: 'flex-start', gap: 3 },
  splitNote: { color: theme.textMuted, fontSize: 10 },
});

export default ExpensesTab;
