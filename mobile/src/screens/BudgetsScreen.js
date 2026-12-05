import React, { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import DarkScreen from '../components/DarkScreen';
import GradientButton from '../components/GradientButton';
import AppAlert from '../components/AppAlert';
import { Bar, BackHeader, CategoryTile } from '../components/spendingUi';
import { Card, tasksLook } from '../components/tasksUi';
import useSheetBottom from '../hooks/useSheetBottom';
import { fetchBudgets, fetchSpending, saveBudgets } from '../api/spending.api';
import { SPENDING_CATEGORIES, categoryOf, currentMonth, daysLeftInMonth } from '../utils/spending';
import { rupees } from '../utils/format';
import { useStyles, useTheme } from '../theme';

const RING_AT = [50, 80, 100];
// Shown with "+ Set budget" when nothing has a budget or a spend yet.
const STARTERS = ['food', 'shopping', 'travel', 'utilities', 'fun'];

const percentOf = (spent, limit) => Math.floor(Math.round((spent / limit) * 10000) / 100);

/**
 * Monthly budgets (Just me module, design screen 8): a limit per category,
 * the point at which Daizo rings ("Ring me at 50 / 80 / 100%") and the
 * monthly summary on the 1st. The ringing is done by the server, as a push
 * on the alarm-style channel; this screen only sets it up. Every change is
 * saved straight away.
 */
const BudgetsScreen = ({ navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const look = tasksLook(theme);
  const [settings, setSettings] = useState(null);
  const [spent, setSpent] = useState({});
  // The category whose limit is being set: { category, value } or null.
  const [editing, setEditing] = useState(null);
  const [choosing, setChoosing] = useState(false);
  const saving = useRef(Promise.resolve());
  const sheetBottom = useSheetBottom(20);

  const load = useCallback(async () => {
    try {
      const [budgets, summary] = await Promise.all([fetchBudgets(), fetchSpending(currentMonth())]);
      setSettings(budgets);
      setSpent(Object.fromEntries(summary.byCategory.map((row) => [row.category, row.total])));
    } catch (err) {
      setSettings((prev) => prev ?? { budgets: [], ringAt: 80, monthlySummary: true });
      AppAlert.alert('Could not load your budgets', err.message);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // Saves the whole set (PUT replaces it); shown at once, put back if it fails.
  const save = (next) => {
    const before = settings;
    setSettings(next);
    saving.current = saving.current.then(() =>
      saveBudgets(next)
        .then((stored) => setSettings(stored))
        .catch((err) => {
          setSettings(before);
          AppAlert.alert('Could not save', err.message);
        })
    );
  };

  const limitOf = (category) => settings?.budgets.find((b) => b.category === category)?.limit ?? null;

  const setLimit = (category, limit) => {
    const others = settings.budgets.filter((b) => b.category !== category);
    save({ ...settings, budgets: limit ? [...others, { category, limit }] : others });
  };

  const submitLimit = () => {
    const limit = Number(String(editing.value).replace(/,/g, ''));
    if (!(limit > 0)) {
      AppAlert.alert('Budget', 'Type the most you want to spend on it in a month.');
      return;
    }
    setLimit(editing.category, Math.round(limit));
    setEditing(null);
  };

  if (!settings) {
    return (
      <DarkScreen>
        <View style={styles.top}>
          <BackHeader title="Monthly budgets" onBack={() => navigation.goBack()} />
        </View>
        <View style={styles.center}>
          <ActivityIndicator color={look.green} />
        </View>
      </DarkScreen>
    );
  }

  // Categories with a budget, then those spent in without one; a new person sees a few to start.
  const budgeted = settings.budgets.map((b) => b.category);
  const spentIn = Object.keys(spent).filter((key) => spent[key] > 0 && !budgeted.includes(key));
  let keys = [...budgeted, ...spentIn];
  if (!keys.length) keys = STARTERS;
  const others = SPENDING_CATEGORIES.map((c) => c.key).filter((key) => !keys.includes(key));
  const daysLeft = daysLeftInMonth();

  const lineOf = (key, limit) => {
    const used = spent[key] ?? 0;
    const percent = percentOf(used, limit);
    if (percent >= 100) return `${rupees(used - limit)} over budget`;
    if (percent >= settings.ringAt) return 'Almost there';
    return `${rupees(limit - used)} left · ${daysLeft ? `${daysLeft} day${daysLeft === 1 ? '' : 's'} to go` : 'last day'}`;
  };

  return (
    <DarkScreen>
      <View style={styles.top}>
        <BackHeader title="Monthly budgets" onBack={() => navigation.goBack()} />
      </View>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text style={styles.intro}>Set a limit per category. Daizo rings you before you cross it.</Text>

        <Card style={styles.card}>
          {keys.map((key, index) => {
            const meta = categoryOf(key);
            const limit = limitOf(key);
            const used = spent[key] ?? 0;
            const hot = limit ? percentOf(used, limit) >= settings.ringAt : false;
            return (
              <TouchableOpacity
                key={key}
                style={[styles.row, (index < keys.length - 1 || others.length) && styles.rowLine]}
                activeOpacity={0.85}
                onPress={() => setEditing({ category: key, value: limit ? String(limit) : '' })}
                accessibilityRole="button"
                accessibilityLabel={limit ? `${meta.label}: ${rupees(used)} of ${rupees(limit)}` : `${meta.label}: set a budget`}
              >
                <CategoryTile category={key} />
                <View style={styles.rowBody}>
                  <View style={styles.rowTop}>
                    <Text style={styles.rowName} numberOfLines={1}>
                      {meta.label}
                    </Text>
                    {limit ? (
                      <Text style={styles.rowAmount}>{`${rupees(used)} / ${rupees(limit)}`}</Text>
                    ) : (
                      <Text style={styles.setBudget}>+ Set budget</Text>
                    )}
                  </View>
                  {limit ? (
                    <>
                      <Bar fraction={used / limit} color={hot ? look.red : meta.color} style={styles.bar} />
                      <Text style={styles.rowLineText}>{lineOf(key, limit)}</Text>
                    </>
                  ) : null}
                </View>
              </TouchableOpacity>
            );
          })}
          {others.length ? (
            <TouchableOpacity style={styles.another} activeOpacity={0.8} onPress={() => setChoosing(true)} accessibilityRole="button">
              <Text style={styles.anotherText}>+ Another category</Text>
            </TouchableOpacity>
          ) : null}
        </Card>

        <View style={styles.line}>
          <Text style={styles.lineText}>{'⏰  Ring me at'}</Text>
          <View style={styles.pills}>
            {RING_AT.map((value) => {
              const on = settings.ringAt === value;
              return (
                <TouchableOpacity
                  key={value}
                  style={[styles.pill, on && styles.pillOn]}
                  activeOpacity={0.8}
                  onPress={() => !on && save({ ...settings, ringAt: value })}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`Ring me at ${value}%`}
                >
                  <Text style={[styles.pillText, on && styles.pillTextOn]}>{`${value}%`}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        <View style={styles.line}>
          <Text style={styles.lineText}>{'\u{1F4C5}  Monthly summary on the 1st'}</Text>
          <Switch
            value={settings.monthlySummary}
            onValueChange={(on) => save({ ...settings, monthlySummary: on })}
            trackColor={{ false: theme.overlayStrong, true: look.greenFill }}
            thumbColor="#FFFFFF"
            ios_backgroundColor="rgba(255,255,255,0.14)"
            accessibilityLabel="Monthly summary on the 1st"
          />
        </View>
        <Text style={styles.note}>
          {`Each budget rings once at ${settings.ringAt}% and once at 100%, every month. Your share of group expenses counts too.`}
        </Text>
      </ScrollView>

      {/* The limit for one category. */}
      <Modal visible={Boolean(editing)} transparent animationType="slide" onRequestClose={() => setEditing(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setEditing(null)} accessibilityLabel="Close" />
          {editing ? (
            <View style={[styles.sheet, { paddingBottom: sheetBottom }]}>
              <View style={styles.grabber} />
              <View style={styles.sheetHead}>
                <CategoryTile category={editing.category} size={40} />
                <Text style={styles.sheetTitle}>{`${categoryOf(editing.category).label} budget`}</Text>
              </View>
              <Text style={styles.sheetMeta}>The most you want to spend on it in a month, your share of groups included.</Text>
              <View style={styles.input}>
                <Text style={styles.inputSign}>{'₹'}</Text>
                <TextInput
                  style={styles.inputText}
                  value={editing.value}
                  onChangeText={(value) => setEditing((now) => ({ ...now, value: value.replace(/[^0-9]/g, '') }))}
                  keyboardType="number-pad"
                  placeholder="12000"
                  placeholderTextColor={theme.textMuted}
                  maxLength={8}
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={submitLimit}
                />
              </View>
              <GradientButton pill title="Save budget" onPress={submitLimit} style={styles.sheetSave} />
              {limitOf(editing.category) ? (
                <TouchableOpacity
                  style={styles.remove}
                  onPress={() => {
                    setLimit(editing.category, null);
                    setEditing(null);
                  }}
                  accessibilityRole="button"
                >
                  <Text style={styles.removeText}>Remove budget</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}
        </KeyboardAvoidingView>
      </Modal>

      {/* "+ Another category": the ones not on the list yet. */}
      <Modal visible={choosing} transparent animationType="slide" onRequestClose={() => setChoosing(false)}>
        <View style={styles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setChoosing(false)} accessibilityLabel="Close" />
          <View style={[styles.sheet, { paddingBottom: sheetBottom }]}>
            <View style={styles.grabber} />
            <Text style={styles.sheetTitle}>Budget for</Text>
            <ScrollView style={styles.chooseList} showsVerticalScrollIndicator={false}>
              {others.map((key) => (
                <TouchableOpacity
                  key={key}
                  style={styles.chooseRow}
                  activeOpacity={0.8}
                  onPress={() => {
                    setChoosing(false);
                    setEditing({ category: key, value: '' });
                  }}
                  accessibilityRole="button"
                >
                  <CategoryTile category={key} size={38} />
                  <Text style={styles.chooseName}>{categoryOf(key).label}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </DarkScreen>
  );
};

const makeStyles = (theme) => {
  const look = tasksLook(theme);
  const field = theme.isDark ? '#181C22' : '#F1F4F8';
  return StyleSheet.create({
    top: { paddingHorizontal: 20 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    content: { paddingHorizontal: 20, paddingBottom: 40 },
    intro: { color: theme.textMuted, fontSize: 15, lineHeight: 21, marginBottom: 14 },
    card: { paddingVertical: 4 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14 },
    rowLine: { borderBottomWidth: 1, borderBottomColor: look.line },
    rowBody: { flex: 1 },
    rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    rowName: { flex: 1, color: theme.text, fontSize: 17, fontWeight: '700' },
    rowAmount: { color: theme.text, fontSize: 16, fontWeight: '800' },
    setBudget: { color: look.green, fontSize: 16, fontWeight: '800' },
    bar: { marginTop: 8 },
    rowLineText: { color: theme.textMuted, fontSize: 13, marginTop: 6 },
    another: { paddingVertical: 14, alignItems: 'center' },
    anotherText: { color: look.green, fontSize: 15, fontWeight: '800' },
    line: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      minHeight: 64,
      borderRadius: 20,
      backgroundColor: look.card,
      borderWidth: 1,
      borderColor: look.cardBorder,
      paddingLeft: 18,
      paddingRight: 12,
      marginTop: 14,
    },
    lineText: { flexShrink: 1, color: theme.text, fontSize: 16 },
    pills: { flexDirection: 'row', gap: 6 },
    pill: {
      height: 40,
      minWidth: 62,
      borderRadius: 20,
      borderWidth: 1.5,
      borderColor: look.cardBorder,
      paddingHorizontal: 10,
      alignItems: 'center',
      justifyContent: 'center',
    },
    pillOn: { borderColor: look.greenBorder, backgroundColor: look.greenTint },
    pillText: { color: theme.text, fontSize: 15, fontWeight: '700' },
    pillTextOn: { color: look.green },
    note: { color: theme.textMuted, fontSize: 12, lineHeight: 18, marginTop: 12, marginHorizontal: 4 },
    backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.6)' },
    sheet: {
      maxHeight: '80%',
      backgroundColor: theme.isDark ? '#0F1217' : '#FFFFFF',
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      paddingHorizontal: 20,
    },
    grabber: {
      alignSelf: 'center',
      width: 40,
      height: 5,
      borderRadius: 3,
      backgroundColor: theme.isDark ? '#3A424D' : '#CBD5E1',
      marginTop: 12,
      marginBottom: 16,
    },
    sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    sheetTitle: { color: theme.text, fontSize: 22, fontWeight: '800' },
    sheetMeta: { color: theme.textMuted, fontSize: 13, lineHeight: 19, marginTop: 8 },
    input: {
      flexDirection: 'row',
      alignItems: 'center',
      height: 60,
      borderRadius: 18,
      backgroundColor: field,
      paddingHorizontal: 18,
      marginTop: 16,
    },
    inputSign: { color: theme.textMuted, fontSize: 22, fontWeight: '800', marginRight: 6 },
    inputText: { flex: 1, color: theme.text, fontSize: 22, fontWeight: '800' },
    sheetSave: { marginTop: 16 },
    remove: { alignItems: 'center', paddingVertical: 14 },
    removeText: { color: theme.coral, fontSize: 15, fontWeight: '700' },
    chooseList: { flexGrow: 0, marginTop: 8 },
    chooseRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 9 },
    chooseName: { color: theme.text, fontSize: 16, fontWeight: '600' },
  });
};

export default BudgetsScreen;
