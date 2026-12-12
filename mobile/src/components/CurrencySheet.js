import React from 'react';
import { View, Text, Modal, Pressable, TouchableOpacity, StyleSheet, Animated } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import useSheetBottom from '../hooks/useSheetBottom';
import useSheetDrag from '../hooks/useSheetDrag';
import { radius, spacing, useStyles, useTheme } from '../theme';
import { CURRENCIES, chooseCurrency, detectCurrency, useCurrency } from '../utils/currency';
import { groupDigits } from '../utils/format';

// Bottom sheet behind Profile > Currency: ₹, $, € or £. The one for where the
// phone is is marked "Your region" and is what shows until the person picks.
// Picking one applies it at once, keeps it, and closes the sheet.
const CurrencySheet = ({ visible, onClose }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const current = useCurrency();
  const regional = detectCurrency();
  const sheetBottom = useSheetBottom(spacing.xl);
  const drag = useSheetDrag({ visible, onClose });

  const choose = (code) => {
    chooseCurrency(code);
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <Animated.View style={[styles.sheet, { paddingBottom: sheetBottom }, drag.sheetStyle]} {...drag.handleProps}>
          <View style={styles.grabber} />
          <Text style={styles.title}>Currency</Text>
          <Text style={styles.hint}>How amounts are shown to you in Daizo.</Text>

          {CURRENCIES.map((option, index) => {
            const selected = option.code === current.code;
            const tint = selected ? theme.accentGreen : theme.textMuted;
            const example = `${option.symbol}${Math.round(100000).toLocaleString(option.locale)}`;
            return (
              <TouchableOpacity
                key={option.code}
                style={[styles.row, index > 0 && styles.rowBorder]}
                activeOpacity={0.7}
                onPress={() => choose(option.code)}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
              >
                <View style={[styles.icon, selected && styles.iconSelected]}>
                  <Text style={[styles.symbol, { color: tint }]}>{option.symbol}</Text>
                </View>
                <View style={styles.body}>
                  <Text style={styles.label}>
                    {option.name}
                    {option.code === regional ? <Text style={styles.tag}>{'  ·  Your region'}</Text> : null}
                  </Text>
                  <Text style={styles.sub}>{example}</Text>
                </View>
                <Ionicons
                  name={selected ? 'radio-button-on' : 'radio-button-off'}
                  size={20}
                  color={tint}
                />
              </TouchableOpacity>
            );
          })}
          <Text style={styles.note}>
            Only the symbol changes. Amounts are not converted, so everyone in a group should use the same currency.
          </Text>
        </Animated.View>
      </View>
    </Modal>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: theme.sheet,
    borderTopLeftRadius: radius.lg + 8,
    borderTopRightRadius: radius.lg + 8,
    borderWidth: 1,
    borderColor: theme.border,
    paddingHorizontal: spacing.lg,
  },
  grabber: {
    alignSelf: 'center',
    width: 42,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.overlayBold,
    marginTop: spacing.sm,
    marginBottom: spacing.md,
  },
  title: { color: theme.text, fontSize: 17, fontWeight: '800' },
  hint: { color: theme.textMuted, fontSize: 13, marginTop: 4, marginBottom: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.sm + 4,
  },
  rowBorder: { borderTopWidth: 1, borderTopColor: theme.border },
  icon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: theme.overlay,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconSelected: { backgroundColor: 'rgba(0,196,208,0.14)' },
  symbol: { fontSize: 17, fontWeight: '800' },
  note: { color: theme.textMuted, fontSize: 11, lineHeight: 16, marginTop: spacing.sm },
  tag: { color: theme.accentGreen, fontSize: 11, fontWeight: '700' },
  body: { flex: 1, marginLeft: spacing.sm + 4, marginRight: spacing.sm },
  label: { color: theme.text, fontSize: 14, fontWeight: '700' },
  sub: { color: theme.textMuted, fontSize: 11, marginTop: 2 },
});

export default CurrencySheet;
