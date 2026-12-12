import React, { useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Image,
  ActivityIndicator,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import DarkScreen from '../components/DarkScreen';
import ScreenHeader from '../components/ScreenHeader';
import Avatar from '../components/Avatar';
import GradientButton from '../components/GradientButton';
import SelectField from '../components/SelectField';
import { useAuth } from '../context/AuthContext';
import { createExpense, updateGroupExpense } from '../api/groups.api';
import { guessCategory } from '../utils/spending';
import { uploadReceipt, scanReceipt } from '../api/spending.api';
import { isNoCredits, showNoCredits } from '../components/NoCreditsSheet';
import { absoluteUrl } from '../utils/attachments';

const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
import { radius, spacing, useStyles, useTheme } from '../theme';
import { usd } from '../utils/format';
import AppAlert from '../components/AppAlert';
import { ensureCamera, PICK_COMPATIBLE } from '../utils/mediaAccess';
import { currencySymbol } from '../utils/currency';

const CATEGORIES = [
  { label: 'General', value: 'general' },
  { label: 'Food', value: 'food' },
  { label: 'Stay', value: 'stay' },
  { label: 'Travel', value: 'travel' },
  { label: 'Fun', value: 'fun' },
  { label: 'Shopping', value: 'shopping' },
  { label: 'Bills', value: 'utilities' },
  { label: 'Other', value: 'other' },
];

const round2 = (n) => Math.round(n * 100) / 100;
const idOf = (ref) => String(ref?._id ?? ref ?? '');

// What a typed description suggests, in this screen's categories.
const GROUP_KEY = { health: 'other', education: 'other' };
const guessGroupCategory = (text) => {
  const key = guessCategory(text);
  return key ? GROUP_KEY[key] ?? key : null;
};

// Editing: were the shares split equally (to the paisa the server rounds to)?
const looksEqual = (splits, amount) => {
  if (!splits.length) return true;
  const share = amount / splits.length;
  return splits.every((s) => Math.abs((Number(s.amount) || 0) - share) < 0.02 * splits.length);
};

const AddExpenseScreen = ({ route, navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const { groupId } = route.params;
  // Editing one already saved (Edit on the expense screen).
  const editing = route.params?.expense ?? null;
  const editSplits = editing?.splits ?? [];
  const editEqual = editing ? looksEqual(editSplits, Number(editing.amount) || 0) : true;
  // Everyone who can be in the split: the group, plus anyone already in this
  // expense who has since left it.
  const members = useMemo(() => {
    const list = [...(route.params?.members ?? [])];
    const seen = new Set(list.map((m) => idOf(m)));
    for (const ref of [editing?.paidBy, ...editSplits.map((s) => s.user)]) {
      if (ref?._id && !seen.has(idOf(ref))) {
        seen.add(idOf(ref));
        list.push(ref);
      }
    }
    return list;
  }, [route.params?.members, editing]);
  const { user } = useAuth();

  const [amountText, setAmountText] = useState(editing ? String(editing.amount ?? '') : '');
  const [description, setDescription] = useState(editing?.description ?? route.params?.description ?? '');
  const [category, setCategory] = useState(editing?.category ?? guessGroupCategory(route.params?.description) ?? 'general');
  // Once a category is picked by hand, typing no longer changes it.
  const pickedByHand = useRef(Boolean(editing));
  const [paidBy, setPaidBy] = useState(editing ? idOf(editing.paidBy) : user?._id ?? members[0]?._id);
  const [splitMode, setSplitMode] = useState(editEqual ? 'equal' : 'custom');
  const [participants, setParticipants] = useState(() =>
    editing ? editSplits.map((s) => idOf(s.user)) : members.map((m) => m._id)
  );
  const [customAmounts, setCustomAmounts] = useState(() =>
    editing && !editEqual ? Object.fromEntries(editSplits.map((s) => [idOf(s.user), String(s.amount)])) : {}
  );

  // Bill photo: attached to the expense, and read for a suggested amount and title.
  const [receipt, setReceipt] = useState(editing?.receipt ? { url: editing.receipt } : null);
  const [scan, setScan] = useState(null);

  const pickBill = async (camera) => {
    if (camera && !(await ensureCamera('take a photo of the bill'))) return;
    const result = camera
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7, ...PICK_COMPATIBLE });
    if (result.canceled || !result.assets?.length) return;
    const asset = result.assets[0];
    if (asset.fileSize && asset.fileSize > MAX_RECEIPT_BYTES) {
      AppAlert.alert('Photo too large', 'Pick a bill photo under 10 MB.');
      return;
    }
    const file = { uri: asset.uri, name: asset.fileName ?? `receipt-${Date.now()}.jpg`, type: asset.mimeType ?? 'image/jpeg' };
    setReceipt(file);
    setScan('reading');
    let found = null;
    try {
      found = await scanReceipt(file);
    } catch (err) {
      setScan(null);
      if (isNoCredits(err)) showNoCredits(err);
      return;
    }
    const value = Number(found?.amount);
    if (!(value > 0) && !found?.title) {
      setScan(null);
      return;
    }
    setScan({ amount: value > 0 ? value : null, title: found?.title ?? '', category: found?.category ?? null });
  };

  const addBill = () => {
    if (receipt) {
      AppAlert.alert('Bill photo', null, [
        { text: 'Remove it', style: 'destructive', onPress: () => { setReceipt(null); setScan(null); } },
        { text: 'Pick another', onPress: () => pickBill(false) },
        { text: 'Cancel', style: 'cancel' },
      ]);
      return;
    }
    AppAlert.alert('Scan a bill', 'Daizo reads the total and the name for you.', [
      { text: 'Take a photo', onPress: () => pickBill(true) },
      { text: 'Choose from gallery', onPress: () => pickBill(false) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const applyScan = () => {
    if (!scan || scan === 'reading') return;
    if (scan.amount) setAmountText(String(Math.round(scan.amount * 100) / 100));
    if (scan.title) onDescription(scan.title);
    const key = scan.category ? guessGroupCategory(scan.category) ?? (CATEGORIES.some((c) => c.value === scan.category) ? scan.category : null) : null;
    if (key && !pickedByHand.current) setCategory(key);
    setScan(null);
  };

  const onDescription = (text) => {
    setDescription(text);
    if (pickedByHand.current) return;
    const guess = guessGroupCategory(text);
    if (guess) setCategory(guess);
  };
  const pickCategory = (value) => {
    pickedByHand.current = true;
    setCategory(value);
  };
  const [payerPickerOpen, setPayerPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const amount = Number.parseFloat(amountText) || 0;

  // Equal mode mirrors the server's rule: floor the share, give the remainder
  // to the first participant, so the preview always matches what gets saved.
  const equalShares = useMemo(() => {
    if (!participants.length || !amount) return {};
    const share = Math.floor((amount / participants.length) * 100) / 100;
    const shares = {};
    participants.forEach((id) => {
      shares[id] = share;
    });
    shares[participants[0]] = round2(share + (amount - share * participants.length));
    return shares;
  }, [participants, amount]);

  const customTotal = useMemo(
    () => participants.reduce((sum, id) => sum + (Number.parseFloat(customAmounts[id]) || 0), 0),
    [participants, customAmounts]
  );

  const toggleParticipant = (memberId) => {
    setParticipants((prev) =>
      prev.includes(memberId) ? prev.filter((id) => id !== memberId) : [...prev, memberId]
    );
  };

  const submit = async () => {
    if (amount <= 0) {
      AppAlert.alert('Enter an amount', 'The expense amount must be greater than zero.');
      return;
    }
    if (!description.trim()) {
      AppAlert.alert('Add a description', 'Give the expense a short description.');
      return;
    }
    if (!participants.length) {
      AppAlert.alert('Pick people', 'Select at least one person to split between.');
      return;
    }
    if (splitMode === 'custom' && Math.abs(customTotal - amount) >= 0.01) {
      AppAlert.alert(
        'Split does not add up',
        `Custom amounts total ${usd(customTotal)} but the expense is ${usd(amount)}.`
      );
      return;
    }

    setSaving(true);
    try {
      let receiptUrl = receipt?.url ?? null;
      if (receipt?.uri) receiptUrl = await uploadReceipt(receipt);
      const save = editing ? (payload) => updateGroupExpense(editing._id, payload) : (payload) => createExpense(groupId, payload);
      await save({
        description: description.trim(),
        amount: round2(amount),
        paidBy,
        category,
        ...(receiptUrl ? { receipt: receiptUrl } : {}),
        splitType: splitMode === 'equal' ? 'equal' : 'exact',
        ...(splitMode === 'equal'
          ? { participants }
          : {
              splits: participants.map((id) => ({
                user: id,
                amount: round2(Number.parseFloat(customAmounts[id]) || 0),
              })),
            }),
      });
      navigation.goBack();
    } catch (err) {
      if (editing && [400, 404, 405].includes(err.status)) {
        AppAlert.alert('Editing is not ready yet', 'Editing group expenses arrives with the next server update. For now, delete it and add it again.');
      } else {
        AppAlert.alert(editing ? 'Could not update expense' : 'Could not add expense', err.message);
      }
    } finally {
      setSaving(false);
    }
  };

  const payer = members.find((m) => m._id === paidBy);

  return (
    <DarkScreen>
      <ScreenHeader
        title={editing ? 'Edit Expense' : 'Add Expense'}
        onBack={navigation.goBack}
        backIcon="close"
        rightIcon="checkmark"
        rightAccent
        rightBusy={saving}
        onRightPress={submit}
      />

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.amountCard}>
            <Text style={styles.amountLabel}>AMOUNT SPENT</Text>
            <View style={styles.amountRow}>
              <Text style={styles.currency}>{currencySymbol()}</Text>
              <TextInput
                style={styles.amountInput}
                value={amountText}
                onChangeText={setAmountText}
                placeholder="0.00"
                placeholderTextColor={theme.placeholder}
                keyboardType="decimal-pad"
              />
            </View>
          </View>

          <TouchableOpacity style={styles.billRow} activeOpacity={0.8} onPress={addBill} accessibilityRole="button">
            <Ionicons name="camera-outline" size={18} color={theme.accentGreen} />
            <Text style={styles.billText}>{receipt ? 'Bill attached' : 'Scan a bill'}</Text>
            {receipt ? (
              <Image source={{ uri: receipt.uri ?? absoluteUrl(receipt.url) }} style={styles.billThumb} />
            ) : (
              <Text style={styles.billHint}>Fills the amount for you</Text>
            )}
          </TouchableOpacity>
          {scan === 'reading' ? (
            <View style={styles.scanRow}>
              <ActivityIndicator size="small" color={theme.accentGreen} />
              <Text style={styles.billHint}>Reading the bill…</Text>
            </View>
          ) : scan ? (
            <View style={styles.scanCard}>
              <Ionicons name="sparkles-outline" size={18} color={theme.accentGreen} />
              <View style={styles.flex}>
                <Text style={styles.scanLabel}>FOUND ON THE BILL</Text>
                <Text style={styles.scanValue} numberOfLines={1}>
                  {[scan.amount ? usd(scan.amount) : null, scan.title || null].filter(Boolean).join(' · ')}
                </Text>
              </View>
              <TouchableOpacity style={styles.scanUse} onPress={applyScan} activeOpacity={0.85}>
                <Text style={styles.scanUseText}>Use this</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setScan(null)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                <Ionicons name="close" size={18} color={theme.textMuted} />
              </TouchableOpacity>
            </View>
          ) : null}

          <Text style={styles.label}>Expense Description</Text>
          <TextInput
            style={styles.field}
            value={description}
            onChangeText={onDescription}
            placeholder="e.g. Dinner at the beach shack"
            placeholderTextColor={theme.textMuted}
          />

          <Text style={styles.label}>Category</Text>
          <SelectField value={category} options={CATEGORIES} onChange={pickCategory} />

          <Text style={styles.label}>Paid By</Text>
          <TouchableOpacity
            style={styles.payerRow}
            activeOpacity={0.8}
            onPress={() => setPayerPickerOpen((open) => !open)}
          >
            <Avatar name={payer?.name} uri={payer?.avatar} size={32} solid />
            <Text style={styles.payerName}>
              {payer?.name}
              {payer?._id === user?._id ? ' (You)' : ''}
            </Text>
            <Text style={styles.changeLink}>Change</Text>
            <Ionicons name="chevron-forward" size={14} color={theme.accentBlue} />
          </TouchableOpacity>

          {payerPickerOpen && (
            <View style={styles.payerPicker}>
              {members.map((member) => (
                <TouchableOpacity
                  key={member._id}
                  style={styles.payerOption}
                  activeOpacity={0.7}
                  onPress={() => {
                    setPaidBy(member._id);
                    setPayerPickerOpen(false);
                  }}
                >
                  <Avatar name={member.name} uri={member?.avatar} size={26} solid />
                  <Text style={styles.payerOptionText}>{member.name}</Text>
                  {member._id === paidBy && (
                    <Ionicons name="checkmark" size={16} color={theme.accentGreen} />
                  )}
                </TouchableOpacity>
              ))}
            </View>
          )}

          <View style={styles.splitHeader}>
            <Text style={[styles.label, styles.labelInline]}>Split Between</Text>
            <View style={styles.modeToggle}>
              {['equal', 'custom'].map((mode) => (
                <TouchableOpacity
                  key={mode}
                  style={[styles.modeButton, splitMode === mode && styles.modeButtonActive]}
                  onPress={() => setSplitMode(mode)}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[styles.modeText, splitMode === mode && styles.modeTextActive]}
                  >
                    {mode === 'equal' ? 'Equal' : 'Custom'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          {members.map((member) => {
            const included = participants.includes(member._id);
            return (
              <TouchableOpacity
                key={member._id}
                style={[styles.splitRow, included && styles.splitRowActive]}
                activeOpacity={0.8}
                onPress={() => toggleParticipant(member._id)}
              >
                <View style={[styles.checkbox, included && styles.checkboxOn]}>
                  {included && <Ionicons name="checkmark" size={12} color="#04241A" />}
                </View>
                <Avatar name={member.name} uri={member?.avatar} size={28} solid />
                <Text style={styles.splitName} numberOfLines={1}>
                  {member.name}
                  {member._id === user?._id ? ' (You)' : ''}
                </Text>

                {splitMode === 'custom' && included ? (
                  <TextInput
                    style={styles.customInput}
                    value={customAmounts[member._id] ?? ''}
                    onChangeText={(text) =>
                      setCustomAmounts((prev) => ({ ...prev, [member._id]: text }))
                    }
                    placeholder="0.00"
                    placeholderTextColor={theme.textMuted}
                    keyboardType="decimal-pad"
                  />
                ) : (
                  <Text style={[styles.splitAmount, !included && styles.splitAmountOff]}>
                    {usd(included ? equalShares[member._id] ?? 0 : 0)}
                  </Text>
                )}
              </TouchableOpacity>
            );
          })}

          {splitMode === 'custom' && (
            <Text
              style={[
                styles.customTotal,
                Math.abs(customTotal - amount) < 0.01 ? styles.customOk : styles.customBad,
              ]}
            >
              Custom total {usd(customTotal)} of {usd(amount)}
            </Text>
          )}

          <GradientButton
            title={editing ? 'Update Expense' : 'Add Expense'}
            onPress={submit}
            loading={saving}
            style={styles.submit}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </DarkScreen>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  flex: { flex: 1 },
  billRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
  },
  billText: { flex: 1, color: theme.text, fontSize: 14, fontWeight: '600' },
  billHint: { color: theme.textMuted, fontSize: 12 },
  billThumb: { width: 32, height: 32, borderRadius: 8 },
  scanRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, paddingHorizontal: 4 },
  scanCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 10,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.accentGreen,
    backgroundColor: theme.surface,
  },
  scanLabel: { color: theme.textMuted, fontSize: 11, fontWeight: '700', letterSpacing: 0.6 },
  scanValue: { color: theme.text, fontSize: 15, fontWeight: '700', marginTop: 2 },
  scanUse: { backgroundColor: theme.accentGreen, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7 },
  scanUseText: { color: '#04121C', fontSize: 13, fontWeight: '800' },
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl },

  amountCard: {
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg,
    paddingVertical: spacing.lg,
    alignItems: 'center',
    marginTop: spacing.sm,
  },
  amountLabel: {
    color: theme.textMuted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  amountRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm },
  currency: { color: theme.accentGreen, fontSize: 26, fontWeight: '700' },
  amountInput: {
    color: theme.text,
    fontSize: 36,
    fontWeight: '800',
    minWidth: 140,
    textAlign: 'center',
    padding: 0,
  },

  label: {
    color: theme.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  labelInline: { marginTop: 0, marginBottom: 0 },
  field: {
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md - 2,
    color: theme.text,
    fontSize: 15,
  },

  payerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg,
    padding: spacing.sm + 2,
  },
  payerName: { flex: 1, color: theme.text, fontSize: 14, fontWeight: '600' },
  changeLink: { color: theme.accentBlue, fontSize: 12, fontWeight: '700' },
  payerPicker: {
    backgroundColor: theme.raised,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.md,
    marginTop: spacing.sm,
    paddingVertical: spacing.xs,
  },
  payerOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  payerOptionText: { flex: 1, color: theme.text, fontSize: 13 },

  splitHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  modeToggle: {
    flexDirection: 'row',
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.sm,
    padding: 2,
  },
  modeButton: { paddingHorizontal: spacing.md, paddingVertical: 4, borderRadius: radius.sm - 2 },
  modeButtonActive: { backgroundColor: theme.overlayStrong },
  modeText: { color: theme.textMuted, fontSize: 11, fontWeight: '700' },
  modeTextActive: { color: theme.text },

  splitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.sm + 2,
    marginBottom: spacing.sm,
  },
  splitRowActive: { borderColor: 'rgba(0,196,208,0.45)' },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: theme.textMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxOn: { backgroundColor: theme.accentFill, borderColor: theme.accentFill },
  splitName: { flex: 1, color: theme.text, fontSize: 13, fontWeight: '600' },
  splitAmount: { color: theme.text, fontSize: 14, fontWeight: '700' },
  splitAmountOff: { color: theme.textMuted },
  customInput: {
    minWidth: 76,
    textAlign: 'right',
    color: theme.text,
    fontSize: 14,
    fontWeight: '700',
    borderBottomWidth: 1,
    borderBottomColor: theme.border,
    paddingVertical: 2,
  },
  customTotal: { fontSize: 12, textAlign: 'right', marginTop: 2 },
  customOk: { color: theme.accentGreen },
  customBad: { color: theme.danger },

  submit: { marginTop: spacing.lg },
});

export default AddExpenseScreen;
