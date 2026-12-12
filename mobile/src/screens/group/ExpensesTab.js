import React, { useMemo, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, ActivityIndicator, RefreshControl, StyleSheet, Switch } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Avatar from '../../components/Avatar';
import MemberAvatars from '../../components/MemberAvatars';
import StatTile from '../../components/StatTile';
import { radius, spacing, useStyles, useTheme } from '../../theme';
import { rupees, formatDate } from '../../utils/format';
import { categoryIcon } from '../../utils/expenseCategory';
import AppAlert from '../../components/AppAlert';
import { SegmentedTabs } from '../../components/tasksUi';
import AppSwitch from '../../components/AppSwitch';
import CountUpAmount from '../../components/CountUpAmount';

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
const explainSimplify = () =>
  AppAlert.alert(
    'Simplify debts',
    'Settles the group in fewer payments. Nobody owes more or less overall, ' +
      'but you may be asked to pay someone other than the person who paid for you.\n\n' +
      `Example: Rahul lends Priya ${rupees(500)} and Aman lends Rahul ${rupees(500)}. With Simplify debts on, ` +
      `Priya pays Aman ${rupees(500)} and Rahul does nothing: one payment instead of two.\n\n` +
      'This changes it for everyone in the group.'
  );

const BalancesCard = ({ debts, simplified, currentUserId, onSettle, settling, onToggleSimplify, simplifyBusy }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const [showAll, setShowAll] = useState(false);
  const mine = debts.filter((d) => idOf(d.from) === currentUserId || idOf(d.to) === currentUserId);
  const others = debts.filter((d) => !mine.includes(d));

  return (
    <View style={styles.balanceCard}>
      <View style={styles.balanceHead}>
        <Text style={styles.balanceTitle}>Balances</Text>
        {onToggleSimplify ? (
          <View style={styles.simplifyRow}>
            <TouchableOpacity
              style={styles.simplifyLabel}
              onPress={explainSimplify}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="What is Simplify debts?"
            >
              <Text style={styles.simplifyText}>Simplify debts</Text>
              <Ionicons name="information-circle-outline" size={14} color={theme.textMuted} />
            </TouchableOpacity>
            {simplifyBusy ? <ActivityIndicator size="small" color={theme.accentGreen} style={styles.simplifySpin} /> : null}
            <AppSwitch
              value={simplified}
              onValueChange={onToggleSimplify}
              disabled={simplifyBusy}
              trackColor={{ false: theme.border, true: theme.accentGreen }}
              thumbColor="#FFFFFF"
              ios_backgroundColor={theme.border}
              style={styles.simplifySwitch}
              accessibilityLabel="Simplify debts"
            />
          </View>
        ) : simplified ? (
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
              <Avatar name={other?.name} uri={other?.avatar} size={30} solid />
              <View style={styles.debtText}>
                <Text style={styles.debtLine} numberOfLines={1}>
                  {iOwe ? `You owe ${other?.name}` : `${other?.name} owes you`}
                </Text>
                <Text style={[styles.debtAmount, { color: iOwe ? OWE_COLOR : theme.accentGreen }]}>
                  {rupees(debt.amount)}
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
                  <Text style={styles.otherAmount}>{rupees(debt.amount)}</Text>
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
  savedTotals,
  groupId,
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
  onToggleSimplify,
  simplifyBusy,
}) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  // All expenses, or only the ones I added.
  const [filter, setFilter] = useState('all');
  const addedByMe = (expense) => {
    const creator = expense.createdBy ?? expense.addedBy;
    return creator ? String(idOf(creator)) === String(currentUserId) : String(idOf(expense.paidBy)) === String(currentUserId);
  };
  const shown = useMemo(
    () => (filter === 'mine' ? expenses.filter(addedByMe) : expenses),
    [filter, expenses, currentUserId]
  );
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

  // One line per expense, as people know it from Splitwise: what it was, who
  // paid and when, and on the right what it means for me (lent / borrowed).
  const renderExpense = ({ item, index }) => {
    const payer = item.paidBy;
    const iPaid = idOf(payer) === currentUserId;
    const splits = item.splits ?? [];
    const mySplit = splits.find((s) => idOf(s.user) === currentUserId);
    const othersOpen = splits.filter((s) => idOf(s.user) !== currentUserId && !s.settled);
    const lent = othersOpen.reduce((sum, s) => sum + s.amount, 0);

    let note = 'not involved';
    let value = null;
    let color = theme.textMuted;
    if (iPaid) {
      if (lent > 0) {
        note = 'you lent';
        value = lent;
        color = theme.accentGreen;
      } else note = 'settled';
    } else if (mySplit) {
      if (mySplit.settled) note = 'settled';
      else {
        note = 'you borrowed';
        value = mySplit.amount;
        color = OWE_COLOR;
      }
    }

    return (
      <TouchableOpacity
        style={styles.row}
        activeOpacity={0.85}
        onPress={() => onOpenExpense?.(item)}
        accessibilityLabel={`${item.description}, ${rupees(item.amount)}, ${note}${value != null ? ` ${rupees(value)}` : ''}`}
      >
        <View style={styles.categoryIcon}>
          <Ionicons name={categoryIcon(item.category)} size={17} color={theme.text} />
        </View>
        <View style={styles.rowBody}>
          <Text style={styles.title} numberOfLines={2}>
            {item.description}
          </Text>
          <Text style={styles.meta} numberOfLines={2}>
            {iPaid ? 'You' : payer?.name ?? 'Someone'} paid {rupees(item.amount)} · {formatDate(item.date)}
          </Text>
        </View>
        <View style={styles.amountColumn}>
          <Text style={[styles.note, { color }]}>{note}</Text>
          {value != null ? <Text style={[styles.amount, { color }]}>{rupees(value)}</Text> : null}
        </View>
      </TouchableOpacity>
    );
  };

  // Total Spent / You Owe / Owed You, counting up (CountUpAmount).
  const statRow = (sums) => (
    <View style={styles.statRow}>
      <StatTile value={<CountUpAmount value={sums.spent} id={`group.${groupId}.spent`} />} label="Total Spent" />
      <StatTile value={<CountUpAmount value={sums.youOwe} id={`group.${groupId}.youOwe`} />} label="You Owe" color={OWE_COLOR} />
      <StatTile
        value={<CountUpAmount value={sums.owedYou} id={`group.${groupId}.owedYou`} />}
        label="Owed You"
        color={theme.accentGreen}
      />
    </View>
  );

  if (loading) {
    // With the totals from last time, they show at once above the spinner.
    return savedTotals ? (
      <View style={styles.list}>
        {statRow(savedTotals)}
        <ActivityIndicator color={theme.accentGreen} style={styles.savedSpinner} />
      </View>
    ) : (
      <View style={styles.loading}>
        <ActivityIndicator color={theme.accentGreen} />
      </View>
    );
  }

  return (
    <FlatList
      data={shown}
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
          {statRow(totals)}
          {/* A server from before Simplify debts sends no debts: no card. */}
          {Array.isArray(totals.debts) ? (
            <BalancesCard
              debts={totals.debts}
              simplified={Boolean(totals.simplifyDebts)}
              currentUserId={currentUserId}
              onSettle={onSettle}
              settling={settling}
              onToggleSimplify={onToggleSimplify}
              simplifyBusy={simplifyBusy}
            />
          ) : null}
          <SegmentedTabs
            style={styles.filter}
            items={[
              { key: 'all', label: 'All expenses' },
              { key: 'mine', label: 'My expenses' },
            ]}
            value={filter}
            onChange={setFilter}
          />
        </View>
      }
      ListEmptyComponent={
        <Text style={styles.empty}>
          {filter === 'mine' && expenses.length
            ? 'You have not added any expenses here yet.'
            : 'No expenses yet. Tap + to add the first one.'}
        </Text>
      }
    />
  );
};

const makeStyles = (theme) => StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { paddingHorizontal: spacing.md, paddingBottom: 100 },
  savedSpinner: { marginTop: spacing.xl },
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
  simplifyRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  simplifyLabel: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  simplifyText: { color: theme.text, fontSize: 12, fontWeight: '600' },
  simplifySpin: { transform: [{ scale: 0.7 }] },
  simplifySwitch: { transform: [{ scale: 0.75 }], marginVertical: -6, marginRight: -6 },
  filter: { marginTop: spacing.lg, marginBottom: spacing.sm },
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

  // One box per expense, like the Group expenses list on the Expenses tab.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    marginBottom: spacing.sm,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg,
  },
  categoryIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: theme.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.sm + 2,
  },
  rowBody: { flex: 1, marginRight: spacing.sm },
  title: { color: theme.text, fontSize: 15, fontWeight: '700' },
  meta: { color: theme.textMuted, fontSize: 12, marginTop: 3 },
  amountColumn: { alignItems: 'flex-end' },
  note: { fontSize: 11, fontWeight: '600' },
  amount: { fontSize: 15, fontWeight: '800', marginTop: 2 },
});

export default ExpensesTab;
