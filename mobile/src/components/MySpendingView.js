import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { AddPill, Card, tasksLook } from './tasksUi';
import { Bar, CategoryTile, Donut, KindPill, MonthSwitcher } from './spendingUi';
import { useSocket } from '../context/SocketProvider';
import { fetchSpending } from '../api/spending.api';
import { categoryOf, currentMonth, monthName, monthTitle, shiftMonth } from '../utils/spending';
import { rupees } from '../utils/format';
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
const MySpendingView = ({ month, onMonth, onAdd, navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const look = tasksLook(theme);
  const [data, setData] = useState(null);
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
      setFailed(false);
    } catch {
      if (shown.current === asked) setFailed(true);
    }
  }, [month]);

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
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.textMuted} />}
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
            <View style={styles.summary}>
              <TouchableOpacity activeOpacity={0.85} onPress={openTrends} accessibilityRole="button" accessibilityLabel={`Spent ${rupees(data.total)}. Open trends`}>
                <Donut parts={rows.map((row) => ({ value: row.total, color: categoryOf(row.category).color }))} size={156} thickness={24}>
                  <Text style={styles.spentLabel}>spent</Text>
                  <Text style={styles.spentValue} numberOfLines={1} adjustsFontSizeToFit>
                    {rupees(data.total)}
                  </Text>
                </Donut>
              </TouchableOpacity>
              <View style={styles.split}>
                <View style={styles.splitRow}>
                  <KindPill />
                  <Text style={styles.splitValue}>{rupees(data.personal)}</Text>
                </View>
                <View style={styles.splitRow}>
                  <KindPill label="My share of groups" group={{}} emoji="" />
                  <Text style={styles.splitValue}>{rupees(data.groupShare)}</Text>
                </View>
                {data.previousMonthTotal ? (
                  <Text style={[styles.change, { color: diff > 0 ? look.orange : look.green }]}>
                    {diff === 0
                      ? `Same as ${previousName}`
                      : `${diff < 0 ? '↓' : '↑'} ${rupees(Math.abs(diff))} vs ${previousName}`}
                  </Text>
                ) : null}
              </View>
            </View>

            <Card style={styles.card}>
              {rows.length ? (
                rows.map((row, index) => {
                  const meta = categoryOf(row.category);
                  const line = categoryLine(row);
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
                        {line ? (
                          <Text style={styles.rowLineText} numberOfLines={1}>
                            {line}
                          </Text>
                        ) : null}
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
      </ScrollView>

      <AddPill label="Add" style={styles.fab} onPress={onAdd} />
    </View>
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    content: { paddingHorizontal: 20, paddingBottom: 130 },
    center: { paddingVertical: 60, alignItems: 'center' },
    summary: { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 14 },
    spentLabel: { color: theme.textMuted, fontSize: 13, fontWeight: '600' },
    spentValue: { color: theme.text, fontSize: 22, fontWeight: '800', maxWidth: 104 },
    split: { flex: 1, gap: 10 },
    splitRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    splitValue: { color: theme.text, fontSize: 15, fontWeight: '600' },
    change: { fontSize: 15, fontWeight: '800' },
    card: { marginTop: 18, paddingVertical: 4 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14 },
    rowLine: { borderBottomWidth: 1, borderBottomColor: tasksLook(theme).line },
    rowBody: { flex: 1 },
    rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    rowName: { flex: 1, color: theme.text, fontSize: 17, fontWeight: '700' },
    rowAmount: { color: theme.text, fontSize: 17, fontWeight: '800' },
    rowLineText: { color: theme.textMuted, fontSize: 13, marginTop: 3 },
    bar: { marginTop: 8 },
    empty: { color: theme.textMuted, fontSize: 14, lineHeight: 21, textAlign: 'center', paddingVertical: 22 },
    fab: { position: 'absolute', right: 20, bottom: 24 },
  });

export default MySpendingView;
