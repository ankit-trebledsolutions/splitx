import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import DarkScreen from '../components/DarkScreen';
import AppAlert from '../components/AppAlert';
import ImageViewer from '../components/ImageViewer';
import { BackHeader, KindPill } from '../components/spendingUi';
import { Card, tasksLook } from '../components/tasksUi';
import { fetchExpense, deleteExpense } from '../api/groups.api';
import { API_ORIGIN } from '../api/client';
import { categoryOf, paidWithLabel } from '../utils/spending';
import { rupees } from '../utils/format';
import { useStyles, useTheme } from '../theme';

const absolute = (url) => (url && url.startsWith('/') ? `${API_ORIGIN}${url}` : url);

const ordinal = (n) => {
  if (n % 100 >= 11 && n % 100 <= 13) return 'th';
  return { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th';
};

/**
 * One of your own expenses (Just me module): what it was, the amount, the
 * day, category, how it was paid, whether it repeats, its receipt, and Edit
 * and Delete. Nobody else can open it.
 *
 * route.params: { expense } as a list had it, or { expenseId }.
 */
const PersonalExpenseScreen = ({ navigation, route }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const look = tasksLook(theme);
  const given = route.params?.expense ?? null;
  const expenseId = given?._id ?? route.params?.expenseId;
  const [expense, setExpense] = useState(given);
  const [viewing, setViewing] = useState(false);

  // Read again on every visit: an edit comes back here.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      if (route.params?.expense) setExpense(route.params.expense);
      fetchExpense(expenseId)
        .then((fresh) => active && setExpense(fresh))
        .catch((err) => {
          if (!active) return;
          if (err?.response?.status === 404) {
            AppAlert.alert('Expense not found', 'It may have been deleted.');
            navigation.goBack();
          }
        });
      return () => {
        active = false;
      };
    }, [expenseId, route.params?.expense, navigation])
  );

  const confirmDelete = () => {
    const copies = expense.repeat ? ' It stops repeating too.' : '';
    AppAlert.alert('Delete expense', `Delete "${expense.description}"?${copies} This cannot be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteExpense(expense._id);
            navigation.goBack();
          } catch (err) {
            AppAlert.alert('Could not delete the expense', err.message);
          }
        },
      },
    ]);
  };

  if (!expense) {
    return (
      <DarkScreen>
        <View style={styles.center}>
          <ActivityIndicator color={look.green} />
        </View>
      </DarkScreen>
    );
  }

  const meta = categoryOf(expense.category);
  const when = new Date(expense.date);
  const paid = paidWithLabel(expense.paidWith);
  const receipt = absolute(expense.receipt);
  const repeatLine = expense.repeat
    ? `Every month on the ${expense.repeat.dayOfMonth}${ordinal(expense.repeat.dayOfMonth)}`
    : expense.repeatOf
      ? 'Added by a monthly repeat'
      : null;

  return (
    <DarkScreen>
      <View style={styles.top}>
        <BackHeader title={expense.description} subtitle="Just me" onBack={() => navigation.goBack()} />
      </View>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text style={styles.amount}>{rupees(expense.amount)}</Text>
        <Text style={styles.meta}>
          {when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} {'·'} {meta.emoji}{' '}
          {meta.label}
        </Text>

        <Card style={styles.card}>
          <View style={[styles.row, styles.rowLine]}>
            <Text style={styles.rowLabel}>Counts in</Text>
            <KindPill />
          </View>
          {paid ? (
            <View style={[styles.row, styles.rowLine]}>
              <Text style={styles.rowLabel}>Paid with</Text>
              <Text style={styles.rowValue}>{paid}</Text>
            </View>
          ) : null}
          {repeatLine ? (
            <View style={[styles.row, styles.rowLine]}>
              <Text style={styles.rowLabel}>{'\u{1F501}  Repeats'}</Text>
              <Text style={styles.rowValue}>{repeatLine}</Text>
            </View>
          ) : null}
          {expense.note ? (
            <View style={[styles.row, styles.rowLine]}>
              <Text style={styles.rowLabel}>Note</Text>
              <Text style={[styles.rowValue, styles.note]}>{expense.note}</Text>
            </View>
          ) : null}
          <View style={styles.row}>
            <Text style={styles.rowLabel}>{'\u{1F4F7}  Receipt'}</Text>
            {receipt ? (
              <TouchableOpacity onPress={() => setViewing(true)} activeOpacity={0.85} accessibilityLabel="Open the receipt">
                <Image source={{ uri: receipt }} style={styles.thumb} />
              </TouchableOpacity>
            ) : (
              <Text style={styles.muted}>none</Text>
            )}
          </View>
        </Card>

        <Text style={styles.private}>Only you can see this expense.</Text>

        <View style={styles.actions}>
          <TouchableOpacity
            style={styles.edit}
            activeOpacity={0.85}
            onPress={() => navigation.navigate('AddPersonalExpense', { expense })}
            accessibilityRole="button"
          >
            <Ionicons name="create-outline" size={18} color={look.green} />
            <Text style={styles.editText}>Edit</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.delete} activeOpacity={0.85} onPress={confirmDelete} accessibilityRole="button">
            <Ionicons name="trash-outline" size={18} color={theme.coral} />
            <Text style={styles.deleteText}>Delete</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      <ImageViewer image={viewing && receipt ? { uri: receipt, title: 'Receipt' } : null} onClose={() => setViewing(false)} />
    </DarkScreen>
  );
};

const makeStyles = (theme) => {
  const look = tasksLook(theme);
  return StyleSheet.create({
    center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    top: { paddingHorizontal: 20 },
    content: { paddingHorizontal: 20, paddingBottom: 40 },
    amount: { color: theme.text, fontSize: 52, fontWeight: '800', textAlign: 'center', marginTop: 18 },
    meta: { color: theme.textMuted, fontSize: 16, textAlign: 'center', marginTop: 4 },
    card: { marginTop: 22, paddingVertical: 2 },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 58, paddingVertical: 10 },
    rowLine: { borderBottomWidth: 1, borderBottomColor: look.line },
    rowLabel: { color: theme.textMuted, fontSize: 15 },
    rowValue: { flexShrink: 1, color: theme.text, fontSize: 15, fontWeight: '700', textAlign: 'right' },
    note: { fontWeight: '500' },
    muted: { color: theme.textMuted, fontSize: 14 },
    thumb: { width: 44, height: 44, borderRadius: 8 },
    private: { color: theme.textMuted, fontSize: 13, textAlign: 'center', marginTop: 14 },
    actions: { flexDirection: 'row', gap: 12, marginTop: 22 },
    edit: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      height: 54,
      borderRadius: 18,
      borderWidth: 1.5,
      borderColor: look.greenBorder,
      backgroundColor: look.greenTint,
    },
    editText: { color: look.green, fontSize: 16, fontWeight: '800' },
    delete: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      height: 54,
      borderRadius: 18,
      borderWidth: 1.5,
      borderColor: look.cardBorder,
    },
    deleteText: { color: theme.coral, fontSize: 16, fontWeight: '800' },
  });
};

export default PersonalExpenseScreen;
