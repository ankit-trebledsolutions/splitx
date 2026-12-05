import React, { useCallback, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from '@react-navigation/native';
import DarkScreen from '../components/DarkScreen';
import { BackHeader } from '../components/spendingUi';
import { Card, SectionLabel, tasksLook } from '../components/tasksUi';
import { fetchBudgets, fetchRepeatingExpenses, fetchSpending, fetchSpendingItems, fetchTrends } from '../api/spending.api';
import { categoryOf, currentMonth, monthShort, shiftMonth } from '../utils/spending';
import { rupees } from '../utils/format';
import { useStyles, useTheme } from '../theme';

const MONTHS = 6;
const CHART = 150;
const DELIVERY = /swiggy|zomato|deliver|blinkit|zepto|dunzo|instamart|bigbasket|eatsure|dominos|domino's/i;

// The category that moved most against last month: { category, percent, up } or null.
const biggestMove = (now, before) => {
  const last = new Map((before?.byCategory ?? []).map((row) => [row.category, row.total]));
  let best = null;
  for (const row of now?.byCategory ?? []) {
    const was = last.get(row.category);
    if (!was) continue;
    const change = row.total - was;
    const percent = Math.round((Math.abs(change) / was) * 100);
    if (percent < 5) continue;
    if (!best || Math.abs(change) > Math.abs(best.change)) best = { category: row.category, change, percent, up: change > 0 };
  }
  return best;
};

// "Most of it is weekend delivery." when the month's spends in it say so.
const habitLine = (items) => {
  const total = items.reduce((sum, item) => sum + item.amount, 0);
  if (!total) return '';
  const weekend = items.filter((item) => [0, 6].includes(new Date(item.date).getDay()));
  const weekendShare = weekend.reduce((sum, item) => sum + item.amount, 0) / total;
  const deliveryWeekend = weekend.filter((item) => DELIVERY.test(item.description ?? ''));
  if (deliveryWeekend.reduce((sum, item) => sum + item.amount, 0) / total > 0.5) return ' Most of it is weekend delivery.';
  if (weekendShare > 0.5) return ' Most of it is at the weekend.';
  const delivery = items.filter((item) => DELIVERY.test(item.description ?? ''));
  if (delivery.reduce((sum, item) => sum + item.amount, 0) / total > 0.5) return ' Most of it is delivery.';
  return '';
};

// The group with the biggest share this month, from each category's top groups.
const biggestGroup = (summary) => {
  const byGroup = new Map();
  for (const row of summary?.byCategory ?? []) {
    for (const group of row.topGroups ?? []) {
      const key = String(group.groupId ?? group._id ?? group.name);
      const now = byGroup.get(key) ?? { name: group.name, amount: 0 };
      now.amount += group.amount;
      byGroup.set(key, now);
    }
  }
  return [...byGroup.values()].sort((a, b) => b.amount - a.amount)[0] ?? null;
};

const listOf = (names) => {
  if (names.length <= 3) return names.join(', ');
  return `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
};

/**
 * Trends (Just me module, design screen 9), opened from the month total on
 * My spending: the last six months side by side, the average month, and a few
 * plain-language things worked out on the phone from the person's own
 * numbers. Tapping a month opens My spending on it.
 */
const TrendsScreen = ({ navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const look = tasksLook(theme);
  const [trends, setTrends] = useState(null);
  const [notes, setNotes] = useState(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const month = currentMonth();
    try {
      const [series, now, before, budgets, repeating] = await Promise.all([
        fetchTrends(MONTHS),
        fetchSpending(month),
        fetchSpending(shiftMonth(month, -1)),
        fetchBudgets().catch(() => null),
        fetchRepeatingExpenses().catch(() => []),
      ]);
      setTrends(series);
      setFailed(false);

      const found = [];
      const move = biggestMove(now, before);
      if (move) {
        let habit = '';
        if (move.up) {
          const page = await fetchSpendingItems({ month, category: move.category, limit: 100 }).catch(() => null);
          habit = page ? habitLine(page.items) : '';
        }
        found.push({
          key: 'move',
          emoji: categoryOf(move.category).emoji,
          parts: [
            `${categoryOf(move.category).label} is ${move.up ? 'up' : 'down'} `,
            { text: `${move.percent}%`, color: move.up ? look.orange : look.green },
            ` this month.${habit}`,
          ],
        });
      }
      if (now.total > 0 && now.groupShare > 0) {
        const percent = Math.round((now.groupShare / now.total) * 100);
        const group = biggestGroup(now);
        found.push({
          key: 'groups',
          emoji: '\u{1F465}',
          parts: [
            { text: `${percent}%` },
            ` of your spending is your share of groups.${group ? ` ${group.name} was the biggest.` : ''}`,
          ],
        });
      }
      if (repeating.length) {
        found.push({
          key: 'repeating',
          emoji: '\u{1F501}',
          parts: [
            `Repeating every month: ${listOf(repeating.map((e) => e.description))}. `,
            { text: rupees(series.repeatingMonthly) },
            ' before you spend anything else.',
          ],
        });
      }
      const limits = budgets?.budgets ?? [];
      if (limits.length) {
        const spent = new Map((now.byCategory ?? []).map((row) => [row.category, row.total]));
        const under = limits.filter((b) => (spent.get(b.category) ?? 0) < b.limit).length;
        found.push({
          key: 'budgets',
          emoji: under * 2 >= limits.length ? '\u{1F3C6}' : '\u{1F6A8}',
          parts:
            under === limits.length && limits.length > 1
              ? ['You stayed under budget in ', { text: `all ${limits.length}` }, ' categories. Nice.']
              : [
                  'You stayed under budget in ',
                  { text: `${under} of ${limits.length}` },
                  ` ${limits.length === 1 ? 'category' : 'categories'}.${under * 2 >= limits.length ? ' Nice.' : ''}`,
                ],
        });
      }
      setNotes(found);
    } catch {
      setFailed(true);
    }
  }, [look.orange, look.green]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const thisMonth = currentMonth();
  const highest = trends ? Math.max(...trends.months.map((m) => m.total), 1) : 1;
  const openMonth = (month) => navigation.navigate('MainTabs', { screen: 'Expenses', params: { tab: 'mine', month } });

  return (
    <DarkScreen>
      <View style={styles.top}>
        <BackHeader title="Trends" subtitle={`Last ${MONTHS} months`} onBack={() => navigation.goBack()} />
      </View>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.textMuted} />}
      >
        {!trends ? (
          <View style={styles.center}>
            {failed ? (
              <TouchableOpacity onPress={load} activeOpacity={0.8}>
                <Text style={styles.empty}>Could not load your trends. Tap to try again.</Text>
              </TouchableOpacity>
            ) : (
              <ActivityIndicator color={look.green} />
            )}
          </View>
        ) : (
          <>
            <View style={styles.averageRow}>
              <Text style={styles.average}>{rupees(trends.average)}</Text>
              <Text style={styles.averageLabel}>average a month</Text>
            </View>

            <View style={styles.chart}>
              {trends.months.map((m) => {
                const current = m.month === thisMonth;
                const height = Math.max(6, Math.round((m.total / highest) * CHART));
                return (
                  <TouchableOpacity
                    key={m.month}
                    style={styles.column}
                    activeOpacity={0.8}
                    onPress={() => openMonth(m.month)}
                    accessibilityRole="button"
                    accessibilityLabel={`${monthShort(m.month)}: ${rupees(m.total)}`}
                  >
                    <View style={styles.barArea}>
                      {current ? (
                        <LinearGradient colors={theme.gradient} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={[styles.bar, { height }]} />
                      ) : (
                        <View style={[styles.bar, styles.barPast, { height }]} />
                      )}
                    </View>
                    <Text style={[styles.month, current && styles.monthNow]}>{monthShort(m.month)}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <SectionLabel title="What Daizo noticed" style={styles.label} />
            <Card style={styles.card}>
              {notes === null ? (
                <View style={styles.notesLoading}>
                  <ActivityIndicator color={look.green} />
                </View>
              ) : notes.length ? (
                notes.map((note, index) => (
                  <View key={note.key} style={[styles.note, index < notes.length - 1 && styles.noteLine]}>
                    <Text style={styles.noteEmoji}>{note.emoji}</Text>
                    <Text style={styles.noteText}>
                      {note.parts.map((part, i) =>
                        typeof part === 'string' ? (
                          part
                        ) : (
                          <Text key={i} style={[styles.strong, part.color && { color: part.color }]}>
                            {part.text}
                          </Text>
                        )
                      )}
                    </Text>
                  </View>
                ))
              ) : (
                <Text style={styles.empty}>Add a few expenses and Daizo will point out what changes from month to month.</Text>
              )}
            </Card>
          </>
        )}
      </ScrollView>
    </DarkScreen>
  );
};

const makeStyles = (theme) => {
  const look = tasksLook(theme);
  return StyleSheet.create({
    top: { paddingHorizontal: 20 },
    content: { paddingHorizontal: 20, paddingBottom: 40 },
    center: { paddingVertical: 60, alignItems: 'center' },
    averageRow: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 8, marginTop: 4 },
    average: { color: theme.text, fontSize: 28, fontWeight: '800' },
    averageLabel: { color: theme.textMuted, fontSize: 14 },
    chart: { flexDirection: 'row', alignItems: 'flex-end', gap: 12, marginTop: 16 },
    column: { flex: 1, alignItems: 'stretch' },
    barArea: { height: CHART, justifyContent: 'flex-end' },
    bar: { borderRadius: 6, width: '100%' },
    barPast: { backgroundColor: theme.isDark ? '#22272E' : '#E2E8F0' },
    month: { color: theme.textMuted, fontSize: 12, fontWeight: '700', textAlign: 'center', marginTop: 8 },
    monthNow: { color: theme.text, fontWeight: '800' },
    label: { marginTop: 22 },
    card: { paddingVertical: 4 },
    notesLoading: { paddingVertical: 24, alignItems: 'center' },
    note: { flexDirection: 'row', gap: 12, paddingVertical: 12 },
    noteLine: { borderBottomWidth: 1, borderBottomColor: look.line },
    noteEmoji: { fontSize: 15, lineHeight: 20 },
    noteText: { flex: 1, color: theme.text, fontSize: 13, lineHeight: 20 },
    strong: { fontWeight: '800' },
    empty: { color: theme.textMuted, fontSize: 13, lineHeight: 19, textAlign: 'center', paddingVertical: 20 },
  });
};

export default TrendsScreen;
