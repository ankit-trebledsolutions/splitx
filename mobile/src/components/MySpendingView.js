import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, RefreshControl, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { AddPill, Card, tasksLook } from './tasksUi';
import { Bar, CategoryTile, Donut, KindPill, MonthSwitcher } from './spendingUi';
import { useSocket } from '../context/SocketProvider';
import { fetchSpending } from '../api/spending.api';
import { categoryOf, currentMonth, monthName, monthTitle, shiftMonth } from '../utils/spending';
import { rupees } from '../utils/format';
import CountUpAmount from './CountUpAmount';
import useSavedTotals from '../hooks/useSavedTotals';
import { useStyles, useTheme } from '../theme';

// "₹3,100 is your share of Flat 302" / "Goa Trip ₹5,600 · Flat 302 ₹600"
const categoryLine = (row) => {
  const groups = row.topGroups ?? [];
  if (!groups.length) return null;
  if (groups.length === 1) return `${rupees(groups[0].amount)} is your share of ${groups[0].name}`;
  return groups
    .slice(0, 2)
    .map((g) => `${g.name} ${rupees(g.amount)}`)
    .join(' · ');
};

/**
 * My spending (Just me module, design screen 2): the month's total, what was
 * mine alone and what was my share of groups, the change from last month and
 * every category. Tapping the total opens Trends, a category its list. The
 * Expenses tab shows it first.
 *
 *   month / onMonth   the month shown ("2026-12"), kept by the screen
 *   onAdd             "+ Add": the Who is this for? sheet
 *   navigation        for Trends and a category's list
 */
const MySpendingView = ({ month, onMonth, onAdd, navigation, onScroll, padTop = 0 }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const look = tasksLook(theme);
  const [liveData, setData] = useState(null);
  // This month as shown last time, on screen at once until the server answers.
  const [savedMonth, saveMonth] = useSavedTotals(`spending.${month}`);
  const data = liveData ?? savedMonth ?? null;
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const shown = useRef(month);
  shown.current = month;

  const load = useCallback(async () => {
    const asked = month;
    try {
      const result = await fetchSpending(asked);
      if (shown.current !== asked) return;
      setData(result);
      saveMonth(result);
      setFailed(false);
    } catch {
      if (shown.current === asked) setFailed(true);
    }
  }, [month, saveMonth]);

  // Read on every visit and every month change.
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );
  useEffect(() => {
    setData((prev) => (prev?.month === month ? prev : null));
  }, [month]);

  // An expense added or changed anywhere (a group, another phone) shows at once.
  const { socket } = useSocket() ?? {};
  useEffect(() => {
    if (!socket) return undefined;
    const onChanged = () => load();
    socket.on('spending:changed', onChanged);
    return () => socket.off('spending:changed', onChanged);
  }, [socket, load]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const thisMonth = currentMonth();
  const previousName = monthName(shiftMonth(month, -1));
  const rows = data?.byCategory ?? [];
  const biggest = rows.reduce((max, row) => Math.max(max, row.total), 0);
  const diff = data ? data.total - (data.previousMonthTotal ?? 0) : 0;

  const openTrends = () => navigation.navigate('SpendingTrends');
  const openCategory = (row) => navigation.navigate('SpendingCategory', { category: row.category, month });

  return (
    <View style={styles.flex}>
      <Animated.ScrollView
        contentContainerStyle={[styles.content, { paddingTop: padTop }]}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={theme.textMuted}
            progressViewOffset={padTop}
          />
        }
      >
        <MonthSwitcher
          title={monthTitle(month)}
          onPrev={() => onMonth(shiftMonth(month, -1))}
          onNext={() => onMonth(shiftMonth(month, 1))}
          nextDisabled={month >= thisMonth}
        />

        {!data ? (
          <View style={styles.center}>
            {failed ? (
              <TouchableOpacity onPress={load} activeOpacity={0.8}>
                <Text style={styles.empty}>Could not load your spending. Tap to try again.</Text>
              </TouchableOpacity>
            ) : (
              <ActivityIndicator color={look.green} />
            )}
          </View>
        ) : (
          <>
            {/* One clear number, one bar, one line: what I spent, on what, and how it compares. */}
            <TouchableOpacity
              style={styles.summary}
              activeOpacity={0.85}
              onPress={openTrends}
              accessibilityRole="button"
              accessibilityLabel={`Spent ${rupees(data.total)} in ${monthName(month)}. Open trends`}
            >
              <Text style={styles.spentLabel}>{`SPENT IN ${monthName(month).toUpperCase()}`}</Text>
              <View style={styles.totalRow}>
                <CountUpAmount
                  value={data.total}
                  id={`spending.${month}`}
                  style={styles.spentValue}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                />
                {data.previousMonthTotal && diff !== 0 ? (
                  <Text style={[styles.change, { color: diff > 0 ? look.orange : look.green }]}>
                    {`${diff < 0 ? '↓' : '↑'} ${rupees(Math.abs(diff))} vs ${previousName.slice(0, 3)}`}
                  </Text>
                ) : null}
              </View>
              {rows.length ? (
                <View style={styles.stack}>
                  {rows.map((row) => (
                    <View key={row.category} style={{ flex: row.total, backgroundColor: categoryOf(row.category).color }} />
                  ))}
                </View>
              ) : null}
              <Text style={styles.splitLine}>
                {`${rupees(data.personal)} just you · ${rupees(data.groupShare)} your share of groups`}
              </Text>
            </TouchableOpacity>

            <Card style={styles.card}>
              {rows.length ? (
                rows.map((row, index) => {
                  const meta = categoryOf(row.category);
                  return (
                    <TouchableOpacity
                      key={row.category}
                      style={[styles.row, index < rows.length - 1 && styles.rowLine]}
                      activeOpacity={0.85}
                      onPress={() => openCategory(row)}
                      accessibilityRole="button"
                      accessibilityLabel={`${meta.label}, ${rupees(row.total)}`}
                    >
                      <CategoryTile category={row.category} />
                      <View style={styles.rowBody}>
                        <View style={styles.rowTop}>
                          <Text style={styles.rowName} numberOfLines={1}>
                            {meta.label}
                          </Text>
                          <Text style={styles.rowAmount}>{rupees(row.total)}</Text>
                        </View>
                        <Bar fraction={biggest ? row.total / biggest : 0} color={meta.color} style={styles.bar} />
                      </View>
                    </TouchableOpacity>
                  );
                })
              ) : (
                <Text style={styles.empty}>
                  {`Nothing spent in ${monthName(month)} yet. Add your own expense, and your share of every group bill shows up here by itself.`}
                </Text>
              )}
            </Card>
          </>
        )}
      </Animated.ScrollView>

      <AddPill label="Add" style={styles.fab} onPress={onAdd} />
    </View>
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    content: { paddingHorizontal: 20, paddingBottom: 130 },
    center: { paddingVertical: 60, alignItems: 'center' },
    summary: {
      marginTop: 12,
      padding: 18,
      borderRadius: 22,
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.border,
    },
    totalRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10, marginTop: 6 },
    stack: { flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden', marginTop: 14, gap: 2 },
    splitLine: { color: theme.textMuted, fontSize: 12.5, marginTop: 10 },
    spentLabel: { color: theme.textMuted, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
    spentValue: { color: theme.text, fontSize: 32, fontWeight: '800', letterSpacing: -0.6, flexShrink: 1 },
    split: { flex: 1, gap: 8 },
    splitRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
    splitValue: { color: theme.text, fontSize: 13, fontWeight: '600' },
    change: { fontSize: 13, fontWeight: '800' },
    card: { marginTop: 16, paddingVertical: 2 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11 },
    rowLine: { borderBottomWidth: 1, borderBottomColor: tasksLook(theme).line },
    rowBody: { flex: 1 },
    rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    rowName: { flex: 1, color: theme.text, fontSize: 14, fontWeight: '700' },
    rowAmount: { color: theme.text, fontSize: 14, fontWeight: '800' },
    rowLineText: { color: theme.textMuted, fontSize: 12, marginTop: 2 },
    bar: { marginTop: 6 },
    empty: { color: theme.textMuted, fontSize: 13, lineHeight: 19, textAlign: 'center', paddingVertical: 20 },
    fab: { position: 'absolute', right: 20, bottom: 24 },
  });

export default MySpendingView;
