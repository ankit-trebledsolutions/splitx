import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import DarkScreen from '../components/DarkScreen';
import { Bar, BackHeader, KindPill } from '../components/spendingUi';
import { Card, SectionLabel, SegmentedTabs, tasksLook } from '../components/tasksUi';
import { fetchSpending, fetchSpendingItems } from '../api/spending.api';
import { categoryOf, monthTitle, paidWithLabel } from '../utils/spending';
import { rupees } from '../utils/format';
import { useStyles, useTheme } from '../theme';

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'personal', label: 'Just me' },
  { key: 'group', label: 'Groups' },
];

const PAGE = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

const dayStart = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
// Monday of the week a day is in.
const weekStart = (date) => {
  const d = dayStart(date);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
};
const short = (date) => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

// "This week" / "Last week" / "17 – 23 Nov"
const weekLabel = (start) => {
  const thisWeek = weekStart(new Date()).getTime();
  if (start.getTime() === thisWeek) return 'This week';
  if (start.getTime() === thisWeek - 7 * DAY_MS) return 'Last week';
  const end = new Date(start.getTime() + 6 * DAY_MS);
  return `${start.getDate()} – ${short(end)}`;
};

// "Today" / "Yesterday" / "2 Dec"
const dayLabel = (value) => {
  const date = new Date(value);
  const days = Math.round((dayStart(new Date()) - dayStart(date)) / DAY_MS);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return short(date);
};

// "Today · UPI" / "2 Dec · your share of ₹2,400"
const metaOf = (item) => {
  const parts = [dayLabel(item.date)];
  if (item.kind === 'group') {
    parts.push(item.fullAmount && item.fullAmount !== item.amount ? `your share of ${rupees(item.fullAmount)}` : 'your share');
  } else {
    const paid = paidWithLabel(item.paidWith);
    if (paid) parts.push(paid);
  }
  return parts.join(' · ');
};

// Items (newest first) in weeks: [{ key, label, total, items }].
const byWeek = (items) => {
  const weeks = [];
  for (const item of items) {
    const start = weekStart(new Date(item.date));
    const key = start.getTime();
    let week = weeks[weeks.length - 1];
    if (!week || week.key !== key) {
      week = { key, label: weekLabel(start), total: 0, items: [] };
      weeks.push(week);
    }
    week.items.push(item);
    week.total += item.amount;
  }
  return weeks;
};

/**
 * One category of My spending for one month (Just me module, design screen
 * 7): its total against its budget, and every spend in it, newest first, in
 * weeks, each marked Just me or with the group it came from. The filter shows
 * only one kind.
 *
 * route.params: { category, month }
 */
const SpendingCategoryScreen = ({ navigation, route }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const look = tasksLook(theme);
  const { category, month } = route.params;
  const meta = categoryOf(category);
  const [kind, setKind] = useState('all');
  const [row, setRow] = useState(null);
  const [items, setItems] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const kindNow = useRef(kind);
  kindNow.current = kind;

  const load = useCallback(async () => {
    const asked = kind;
    fetchSpending(month)
      .then((summary) => setRow(summary.byCategory.find((c) => c.category === category) ?? { category, total: 0, budget: null }))
      .catch(() => {});
    try {
      const page = await fetchSpendingItems({ month, category, kind: asked, limit: PAGE });
      if (kindNow.current !== asked) return;
      setItems(page.items);
      setHasMore(page.hasMore);
    } catch {
      if (kindNow.current === asked) setItems((prev) => prev ?? []);
    }
  }, [month, category, kind]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );
  useEffect(() => {
    setItems(null);
  }, [kind]);

  const more = async () => {
    if (loadingMore || !items) return;
    setLoadingMore(true);
    try {
      const page = await fetchSpendingItems({ month, category, kind, offset: items.length, limit: PAGE });
      setItems((prev) => [...(prev ?? []), ...page.items]);
      setHasMore(page.hasMore);
    } catch {
      // Tapping again tries again.
    } finally {
      setLoadingMore(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const open = (item) =>
    item.kind === 'personal'
      ? navigation.navigate('PersonalExpense', { expenseId: item.expenseId })
      : navigation.navigate('ExpenseDetail', { expenseId: item.expenseId });

  const budget = row?.budget ?? null;

  return (
    <DarkScreen>
      <View style={styles.top}>
        <BackHeader emoji={meta.emoji} title={meta.label} subtitle={monthTitle(month)} onBack={() => navigation.goBack()} />
      </View>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.textMuted} />}
      >
        <View style={styles.totalRow}>
          <Text style={styles.total}>{row ? rupees(row.total) : ' '}</Text>
          {budget ? <Text style={styles.budget}>{`of ${rupees(budget)} budget`}</Text> : null}
        </View>
        {budget ? <Bar fraction={row.total / budget} color={meta.color} height={8} style={styles.bar} /> : null}

        <SegmentedTabs items={FILTERS} value={kind} onChange={setKind} style={styles.filter} />

        {items === null ? (
          <View style={styles.center}>
            <ActivityIndicator color={look.green} />
          </View>
        ) : items.length ? (
          byWeek(items).map((week) => (
            <View key={week.key}>
              <SectionLabel title={week.label} right={rupees(week.total)} />
              <Card style={styles.card}>
                {week.items.map((item, index) => (
                  <TouchableOpacity
                    key={`${item.kind}-${item.expenseId}`}
                    style={[styles.row, index < week.items.length - 1 && styles.rowLine]}
                    activeOpacity={0.85}
                    onPress={() => open(item)}
                    accessibilityRole="button"
                    accessibilityLabel={`${item.description}, ${rupees(item.amount)}`}
                  >
                    <View style={styles.rowBody}>
                      <Text style={styles.rowTitle} numberOfLines={1}>
                        {item.description}
                      </Text>
                      <Text style={styles.rowMeta} numberOfLines={1}>
                        {metaOf(item)}
                      </Text>
                    </View>
                    <View style={styles.rowRight}>
                      <Text style={styles.rowAmount}>{rupees(item.amount)}</Text>
                      <KindPill group={item.group} emoji={item.group ? '' : undefined} />
                    </View>
                  </TouchableOpacity>
                ))}
              </Card>
            </View>
          ))
        ) : (
          <Card style={[styles.card, styles.emptyCard]}>
            <Text style={styles.empty}>
              {kind === 'personal'
                ? `None of your own ${meta.label.toLowerCase()} spends in ${monthTitle(month)}.`
                : kind === 'group'
                  ? `No group shares in ${meta.label} in ${monthTitle(month)}.`
                  : `Nothing in ${meta.label} in ${monthTitle(month)}.`}
            </Text>
          </Card>
        )}

        {hasMore ? (
          <TouchableOpacity style={styles.more} onPress={more} activeOpacity={0.8} disabled={loadingMore}>
            {loadingMore ? <ActivityIndicator color={look.green} /> : <Text style={styles.moreText}>Show more</Text>}
          </TouchableOpacity>
        ) : null}
      </ScrollView>
    </DarkScreen>
  );
};

const makeStyles = (theme) => {
  const look = tasksLook(theme);
  return StyleSheet.create({
    top: { paddingHorizontal: 20 },
    content: { paddingHorizontal: 20, paddingBottom: 40 },
    center: { paddingVertical: 50, alignItems: 'center' },
    totalRow: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 8, marginTop: 4 },
    total: { color: theme.text, fontSize: 28, fontWeight: '800' },
    budget: { color: theme.textMuted, fontSize: 14 },
    bar: { marginTop: 10 },
    filter: { marginTop: 16 },
    card: { paddingVertical: 4 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11 },
    rowLine: { borderBottomWidth: 1, borderBottomColor: look.line },
    rowBody: { flex: 1 },
    rowTitle: { color: theme.text, fontSize: 14, fontWeight: '700' },
    rowMeta: { color: theme.textMuted, fontSize: 12, marginTop: 2 },
    rowRight: { alignItems: 'flex-end', gap: 4 },
    rowAmount: { color: theme.text, fontSize: 14, fontWeight: '800' },
    emptyCard: { marginTop: 16 },
    empty: { color: theme.textMuted, fontSize: 13, lineHeight: 19, textAlign: 'center', paddingVertical: 20 },
    more: { alignItems: 'center', paddingVertical: 14 },
    moreText: { color: look.green, fontSize: 13, fontWeight: '800' },
  });
};

export default SpendingCategoryScreen;
