import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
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
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import DarkScreen from '../components/DarkScreen';
import GradientButton from '../components/GradientButton';
import CalendarPanel from '../components/CalendarPanel';
import AppAlert from '../components/AppAlert';
import { BackButton } from '../components/spendingUi';
import { tasksLook } from '../components/tasksUi';
import useKeyboardLift from '../hooks/useKeyboardLift';
import { createPersonalExpense, updatePersonalExpense, uploadReceipt, scanReceipt } from '../api/spending.api';
import { isNoCredits, showNoCredits } from '../components/NoCreditsSheet';
import { API_ORIGIN } from '../api/client';
import {
  CHIP_CATEGORIES,
  MORE_CATEGORIES,
  PAID_WITH,
  categoryOf,
  guessCategory,
  spendingKey,
} from '../utils/spending';
import { useStyles, useTheme } from '../theme';
import { ensureCamera, PICK_COMPATIBLE } from '../utils/mediaAccess';
import AppSwitch from '../components/AppSwitch';
import { currencySymbol } from '../utils/currency';
import { groupDigits } from '../utils/format';

const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;

// "Today" / "Yesterday" / "3 Dec"
const dayLabel = (date) => {
  const day0 = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day0(new Date()) - day0(date)) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

const IS_IOS = Platform.OS === 'ios';
// iOS keeps KeyboardAvoidingView; Android lifts the screen itself (see useKeyboardLift).
const Root = IS_IOS ? KeyboardAvoidingView : View;

// What the phone's number keyboard typed, kept to an amount: digits and one
// point, up to 8 digits before it and 2 after ("12400.50"). A comma typed for
// the point (some keyboards) counts as one.
const cleanAmount = (text) => {
  const plain = text.replace(/,/g, '.').replace(/[^0-9.]/g, '');
  const point = plain.indexOf('.');
  const whole = (point < 0 ? plain : plain.slice(0, point)).replace(/^0+(?=\d)/, '').slice(0, 8);
  if (point < 0) return whole;
  return `${whole || '0'}.${plain.slice(point + 1).replace(/\./g, '').slice(0, 2)}`;
};

// A receipt URL the server gave back may be relative ("/uploads/...").
const absolute = (url) => (url && url.startsWith('/') ? `${API_ORIGIN}${url}` : url);

/**
 * Adding (or changing) one of your own expenses (Just me module, design
 * screen 5): the amount (tap it for the number keyboard), what it was, a category guessed
 * from that ("Swiggy" → Food), how it was paid, the day, "Repeat every
 * month" and a receipt photo. Only its owner ever sees it.
 *
 * route.params.expense: a personal expense to change instead of a new one.
 */
const AddPersonalExpenseScreen = ({ navigation, route }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const look = tasksLook(theme);
  const editing = route?.params?.expense ?? null;

  const [typed, setTyped] = useState(editing ? String(editing.amount) : '');
  const [description, setDescription] = useState(editing?.description ?? '');
  const [category, setCategory] = useState(editing ? spendingKey(editing.category) : null);
  const [moreOpen, setMoreOpen] = useState(editing ? MORE_CATEGORIES.includes(spendingKey(editing.category)) : false);
  const [paidWith, setPaidWith] = useState(editing ? editing.paidWith ?? null : 'upi');
  const [date, setDate] = useState(editing?.date ? new Date(editing.date) : new Date());
  const [dateOpen, setDateOpen] = useState(false);
  const [repeat, setRepeat] = useState(Boolean(editing?.repeat));
  // { uri, name, type } picked on this phone, or { url } already on the server.
  const [receipt, setReceipt] = useState(editing?.receipt ? { url: editing.receipt } : null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // Bill scan: 'reading' while the server looks at the photo, then what it found.
  const [scan, setScan] = useState(null);
  // Once a category is tapped, typing no longer changes it.
  const pickedByHand = useRef(Boolean(editing));
  const amountRef = useRef(null);
  const { lift, ref: liftRef } = useKeyboardLift();

  const onAmount = (text) => {
    if (error) setError('');
    setTyped(cleanAmount(text));
  };

  const onDescription = (text) => {
    setDescription(text);
    if (error) setError('');
    if (!pickedByHand.current) {
      const guess = guessCategory(text);
      if (guess) {
        setCategory(guess);
        if (MORE_CATEGORIES.includes(guess)) setMoreOpen(true);
      }
    }
  };

  const pickCategory = (key) => {
    pickedByHand.current = true;
    setCategory(key);
  };

  const pickFrom = async (camera) => {
    if (camera && !(await ensureCamera('take a photo of the receipt'))) return;
    const result = camera
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7, ...PICK_COMPATIBLE });
    if (result.canceled || !result.assets?.length) return;
    const asset = result.assets[0];
    if (asset.fileSize && asset.fileSize > MAX_RECEIPT_BYTES) {
      AppAlert.alert('Photo too large', 'Pick a receipt photo under 10 MB.');
      return;
    }
    const file = { uri: asset.uri, name: asset.fileName ?? `receipt-${Date.now()}.jpg`, type: asset.mimeType ?? 'image/jpeg' };
    setReceipt(file);
    readBill(file);
  };

  // Suggests the total and a title from the bill. Nothing is filled in until
  // "Use this" is tapped, and every field can still be changed after.
  const readBill = async (file) => {
    setScan('reading');
    let found = null;
    try {
      found = await scanReceipt(file);
    } catch (err) {
      setScan(null);
      if (isNoCredits(err)) showNoCredits(err);
      return;
    }
    const amount = Number(found?.amount);
    if (!(amount > 0) && !found?.title) {
      setScan(null);
      return;
    }
    setScan({ amount: amount > 0 ? amount : null, title: found?.title ?? '', category: found?.category ?? null });
  };

  const applyScan = () => {
    if (!scan || scan === 'reading') return;
    if (scan.amount) setTyped(cleanAmount(String(scan.amount)));
    if (scan.title) onDescription(scan.title);
    const key = scan.category ? spendingKey(scan.category) : null;
    if (key && !pickedByHand.current) {
      setCategory(key);
      if (MORE_CATEGORIES.includes(key)) setMoreOpen(true);
    }
    if (error) setError('');
    setScan(null);
  };

  const addReceipt = () => {
    if (receipt) {
      AppAlert.alert('Receipt photo', null, [
        { text: 'Remove it', style: 'destructive', onPress: () => { setReceipt(null); setScan(null); } },
        { text: 'Pick another', onPress: () => pickFrom(false) },
        { text: 'Cancel', style: 'cancel' },
      ]);
      return;
    }
    AppAlert.alert('Add receipt photo', null, [
      { text: 'Take a photo', onPress: () => pickFrom(true) },
      { text: 'Choose from gallery', onPress: () => pickFrom(false) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const save = async () => {
    const amount = Number(typed);
    if (!(amount > 0)) {
      setError(`Tap ${currencySymbol()}0.00 and type the amount`);
      return;
    }
    if (!description.trim()) {
      setError('Say what it was, e.g. "Swiggy dinner"');
      return;
    }
    setSaving(true);
    try {
      let receiptUrl = receipt?.url ?? null;
      if (receipt?.uri) receiptUrl = await uploadReceipt(receipt);
      const payload = {
        amount: Math.round(amount * 100) / 100,
        description: description.trim(),
        category: category ?? 'general',
        date: date.toISOString(),
        paidWith: paidWith ?? null,
        receipt: receiptUrl,
        repeat: repeat ? { every: 'month', dayOfMonth: date.getDate() } : null,
      };
      if (editing) {
        // Only what changed, so a copy's repeat is not touched by accident.
        const changes = {};
        if (payload.amount !== editing.amount) changes.amount = payload.amount;
        if (payload.description !== editing.description) changes.description = payload.description;
        if (payload.category !== spendingKey(editing.category)) changes.category = payload.category;
        if (new Date(editing.date).getTime() !== date.getTime()) changes.date = payload.date;
        if ((editing.paidWith ?? null) !== payload.paidWith) changes.paidWith = payload.paidWith;
        if ((editing.receipt ?? null) !== receiptUrl) changes.receipt = receiptUrl;
        if (Boolean(editing.repeat) !== repeat) changes.repeat = payload.repeat;
        const updated = Object.keys(changes).length ? await updatePersonalExpense(editing._id, changes) : editing;
        navigation.navigate({ name: 'PersonalExpense', params: { expense: updated }, merge: true });
        return;
      }
      if (!payload.paidWith) delete payload.paidWith;
      if (!payload.receipt) delete payload.receipt;
      if (!payload.repeat) delete payload.repeat;
      await createPersonalExpense(payload);
      navigation.goBack();
    } catch (err) {
      AppAlert.alert('Could not save the expense', err.message);
    } finally {
      setSaving(false);
    }
  };

  const chip = (key, { emoji, label, on, onPress }) => (
    <TouchableOpacity
      key={key}
      style={[styles.chip, on && styles.chipOn]}
      activeOpacity={0.8}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: Boolean(on) }}
      accessibilityLabel={label}
    >
      {emoji ? <Text style={styles.chipEmoji}>{emoji}</Text> : null}
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </TouchableOpacity>
  );

  const categoryChip = (key) => {
    const meta = categoryOf(key);
    return chip(key, { emoji: meta.chip ?? meta.emoji, label: meta.label, on: category === key, onPress: () => pickCategory(key) });
  };

  return (
    <DarkScreen>
      <Root
        style={[styles.flex, !IS_IOS && { paddingBottom: lift }]}
        {...(IS_IOS ? { behavior: 'padding' } : { ref: liftRef, collapsable: false })}
      >
        <View style={styles.header}>
          <BackButton onPress={() => navigation.goBack()} />
          <Text style={styles.headerTitle}>{editing ? 'Edit expense' : 'Just me'}</Text>
          <TouchableOpacity
            style={styles.day}
            onPress={() => setDateOpen((open) => !open)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Day: ${dayLabel(date)}. Change it`}
          >
            <Text style={styles.dayText}>{dayLabel(date)}</Text>
            <Ionicons name={dateOpen ? 'caret-up' : 'caret-down'} size={12} color={theme.textMuted} />
          </TouchableOpacity>
        </View>

        <ScrollView style={styles.flex} contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {dateOpen ? (
            <CalendarPanel
              value={date}
              allowPast
              onChange={(next) => {
                // A day still to come is not spent yet.
                setDate(next.getTime() > Date.now() ? new Date() : next);
              }}
              onDone={() => setDateOpen(false)}
            />
          ) : null}

          {/* Tapping anywhere on "₹0.00" opens the phone's number keyboard. */}
          <Pressable style={styles.amountRow} onPress={() => amountRef.current?.focus()}>
            <Text style={[styles.currency, !typed && styles.amountEmpty]}>{currencySymbol()}</Text>
            <TextInput
              ref={amountRef}
              style={styles.amountInput}
              value={typed}
              onChangeText={onAmount}
              placeholder="0.00"
              placeholderTextColor={theme.textMuted}
              keyboardType="decimal-pad"
              maxLength={11}
              maxFontSizeMultiplier={1.2}
              accessibilityLabel="Amount"
            />
          </Pressable>
          <TextInput
            style={styles.description}
            value={description}
            onChangeText={onDescription}
            placeholder="What was it?"
            placeholderTextColor={theme.textMuted}
            maxLength={200}
            returnKeyType="done"
            textAlign="center"
          />
          {error ? <Text style={styles.error}>{error}</Text> : null}

          <Text style={styles.label}>Category</Text>
          <View style={styles.wrap}>
            {CHIP_CATEGORIES.map(categoryChip)}
            {moreOpen
              ? MORE_CATEGORIES.map(categoryChip)
              : chip('more', { label: '+ Other', on: false, onPress: () => setMoreOpen(true) })}
          </View>

          <Text style={styles.label}>Paid with</Text>
          <View style={styles.wrap}>
            {PAID_WITH.map((option) =>
              chip(option.value, {
                label: option.label,
                on: paidWith === option.value,
                onPress: () => setPaidWith((now) => (now === option.value ? null : option.value)),
              })
            )}
          </View>

          <View style={styles.line}>
            <View style={styles.lineLabel}>
              <Ionicons name="repeat-outline" size={18} color={theme.textMuted} />
              <Text style={styles.lineText}>Repeat every month</Text>
            </View>
            {/* Own box, centred: iOS 26 draws the switch taller than the frame
                React Native gives it, which pushed it above the row's middle. */}
            <View style={styles.switchBox}>
            <AppSwitch
              value={repeat}
              onValueChange={setRepeat}
              trackColor={{ false: theme.overlayStrong, true: look.greenFill }}
              thumbColor="#FFFFFF"
              ios_backgroundColor="rgba(255,255,255,0.14)"
              accessibilityLabel="Repeat every month"
            />
            </View>
          </View>
          {repeat ? (
            <Text style={styles.hint}>{`Added again on the ${date.getDate()}${ordinal(date.getDate())} of every month.`}</Text>
          ) : null}

          <TouchableOpacity style={styles.line} activeOpacity={0.8} onPress={addReceipt} accessibilityRole="button">
            <View style={styles.lineLabel}>
              <Ionicons name="camera-outline" size={18} color={theme.textMuted} />
              <Text style={styles.lineText}>Add receipt photo</Text>
            </View>
            {receipt ? (
              <Image source={{ uri: receipt.uri ?? absolute(receipt.url) }} style={styles.thumb} />
            ) : (
              <Text style={styles.optional}>Fills the amount for you</Text>
            )}
          </TouchableOpacity>
          {scan === 'reading' ? (
            <View style={styles.scanRow}>
              <ActivityIndicator size="small" color={look.green} />
              <Text style={styles.scanText}>Reading the bill…</Text>
            </View>
          ) : scan ? (
            <View style={styles.scanCard}>
              <Ionicons name="sparkles-outline" size={18} color={look.green} />
              <View style={styles.scanBody}>
                <Text style={styles.scanLabel}>Found on the bill</Text>
                <Text style={styles.scanValue} numberOfLines={1}>
                  {[scan.amount ? `${currencySymbol()}${groupDigits(scan.amount)}` : null, scan.title || null]
                    .filter(Boolean)
                    .join(' · ')}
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
        </ScrollView>

        <View style={styles.bottom}>
          {saving ? (
            <View style={styles.savingRow}>
              <ActivityIndicator color={look.green} />
            </View>
          ) : (
            <GradientButton pill small title="Save" onPress={save} style={styles.save} />
          )}
        </View>
      </Root>
    </DarkScreen>
  );
};

const ordinal = (n) => {
  if (n % 100 >= 11 && n % 100 <= 13) return 'th';
  return { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th';
};

const makeStyles = (theme) => {
  const look = tasksLook(theme);
  const field = theme.isDark ? '#181C22' : '#F1F4F8';
  return StyleSheet.create({
    flex: { flex: 1 },
    header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 6, paddingBottom: 4 },
    headerTitle: { flex: 1, color: theme.text, fontSize: 18, fontWeight: '800' },
    day: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    dayText: { color: theme.textMuted, fontSize: 14, fontWeight: '700' },
    form: { paddingHorizontal: 20, paddingBottom: 16 },
    amountRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, marginTop: 14 },
    currency: { color: theme.text, fontSize: 32, fontWeight: '800' },
    amountInput: {
      minWidth: 110,
      color: theme.text,
      fontSize: 38,
      fontWeight: '800',
      textAlign: 'center',
      padding: 0,
    },
    amountEmpty: { color: theme.textMuted },
    description: { color: theme.textMuted, fontSize: 15, paddingVertical: 6, marginTop: 4 },
    error: { color: theme.danger, fontSize: 12, textAlign: 'center', marginTop: 4 },
    label: {
      color: theme.textMuted,
      fontSize: 11,
      fontWeight: '800',
      letterSpacing: 1.4,
      textTransform: 'uppercase',
      marginTop: 18,
      marginBottom: 8,
    },
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      height: 36,
      borderRadius: 18,
      borderWidth: 1.5,
      borderColor: look.cardBorder,
      backgroundColor: field,
      paddingHorizontal: 13,
    },
    chipOn: { borderColor: look.greenBorder, backgroundColor: look.greenTint },
    chipEmoji: { fontSize: 13 },
    chipText: { color: theme.text, fontSize: 13, fontWeight: '700' },
    chipTextOn: { color: look.green },
    line: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 50,
      borderRadius: 14,
      backgroundColor: field,
      paddingHorizontal: 14,
      marginTop: 12,
    },
    lineText: { flexShrink: 1, color: theme.text, fontSize: 14 },
    lineLabel: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 },
    switchBox: { height: 50, justifyContent: 'center', alignItems: 'flex-end' },
    optional: { color: theme.textMuted, fontSize: 12 },
    scanRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, paddingHorizontal: 4 },
    scanText: { color: theme.textMuted, fontSize: 13 },
    scanCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginTop: 10,
      padding: 12,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: look.green,
      backgroundColor: field,
    },
    scanBody: { flex: 1 },
    scanLabel: { color: theme.textMuted, fontSize: 11, fontWeight: '700', letterSpacing: 0.6 },
    scanValue: { color: theme.text, fontSize: 15, fontWeight: '700', marginTop: 2 },
    scanUse: { backgroundColor: look.green, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7 },
    scanUseText: { color: '#04121C', fontSize: 13, fontWeight: '800' },
    hint: { color: theme.textMuted, fontSize: 12, marginTop: 6, marginLeft: 4 },
    thumb: { width: 34, height: 34, borderRadius: 8 },
    bottom: { paddingHorizontal: 20, paddingBottom: 8 },
    save: { marginTop: 8 },
    savingRow: { height: 46, marginTop: 8, alignItems: 'center', justifyContent: 'center' },
  });
};

export default AddPersonalExpenseScreen;
