import React from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import Avatar from './Avatar';
import { useStyles, useTheme } from '../theme';

/**
 * The pieces the Tasks screens share, drawn as in the Tasks concept
 * (Daizo_tasks_concept_v1): the green accent, raised cards with a hairline
 * border, the segmented tab bar, small-caps section labels, checklist rows
 * and the gradient "+ Task" pill.
 */

// Colours of the concept that the app's palette has no name for.
export const tasksLook = (theme) => ({
  // Green as text and icons / as a fill (dark ink on top) / as a card tint.
  green: theme.isDark ? '#1DE9A0' : '#0B7F73',
  greenFill: '#1DE9A0',
  greenTint: theme.isDark ? '#0D241D' : '#DCFCE7',
  greenBorder: theme.isDark ? '#1DE9A0' : '#0B7F73',
  ink: '#04121C',
  card: theme.isDark ? '#14171C' : '#FFFFFF',
  cardBorder: theme.isDark ? '#22262D' : '#E3E8EF',
  seg: theme.isDark ? '#14171C' : '#E6EBF1',
  segOn: theme.isDark ? '#232A33' : '#FFFFFF',
  line: theme.isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,26,32,0.08)',
  pill: theme.isDark ? '#1E2228' : '#EEF2F6',
  orange: theme.isDark ? '#FF8A3D' : '#B8560E',
  orangeTint: theme.isDark ? '#33200F' : '#FFEDD5',
  blue: theme.isDark ? '#5B9BFF' : '#2F5FD6',
  blueTint: theme.isDark ? '#14233D' : '#DBEAFE',
  red: theme.isDark ? '#FF6B6B' : '#DC2626',
  redTint: theme.isDark ? '#3A1A1C' : '#FEE2E2',
  amber: theme.isDark ? '#F5B342' : '#B45309',
  amberTint: theme.isDark ? '#3A2C12' : '#FEF3C7',
});

export const firstNameOf = (user, fallback = 'Someone') =>
  String(user?.name ?? '').trim().split(/\s+/)[0] || fallback;

export const sameUser = (a, b) => Boolean(a && b) && String(a?._id ?? a) === String(b?._id ?? b);

/**
 * The segmented bar: one raised segment for the tab that is showing. Up to
 * four tabs share the width; more than that scroll sideways.
 *   items: [{ key, label, emoji? }]
 */
export const SegmentedTabs = ({ items, value, onChange, style }) => {
  const styles = useStyles(makeStyles);
  const scroll = items.length > 4;
  const tabs = items.map((item) => {
    const on = item.key === value;
    return (
      <TouchableOpacity
        key={item.key}
        style={[styles.segItem, scroll ? styles.segItemScroll : styles.segItemFill, on && styles.segItemOn]}
        activeOpacity={0.8}
        onPress={() => onChange?.(item.key)}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        accessibilityLabel={item.label}
      >
        {item.emoji ? <Text style={styles.segEmoji}>{item.emoji}</Text> : null}
        <Text style={[styles.segText, on && styles.segTextOn]} numberOfLines={1}>
          {item.label}
        </Text>
      </TouchableOpacity>
    );
  });
  return (
    <View style={[styles.seg, style]}>
      {scroll ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.segScroll}>
          {tabs}
        </ScrollView>
      ) : (
        <View style={styles.segRow}>{tabs}</View>
      )}
    </View>
  );
};

// "DAIRY ........ 2 LEFT"
export const SectionLabel = ({ title, right, style }) => {
  const styles = useStyles(makeStyles);
  return (
    <View style={[styles.sectionLabel, style]}>
      <Text style={styles.sectionText} numberOfLines={1}>
        {String(title).toUpperCase()}
      </Text>
      {right ? <Text style={styles.sectionRight}>{String(right).toUpperCase()}</Text> : null}
    </View>
  );
};

// The square tick box of a checklist row (round for a shopping item).
export const TickBox = ({ done, onPress, round = false, label }) => {
  const styles = useStyles(makeStyles);
  return (
    <TouchableOpacity
      style={[styles.tick, round && styles.tickRound, done && styles.tickDone]}
      onPress={onPress}
      hitSlop={HIT}
      activeOpacity={0.7}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: Boolean(done) }}
      accessibilityLabel={label}
    >
      {done ? <Ionicons name="checkmark" size={18} color="#04121C" /> : null}
    </TouchableOpacity>
  );
};

/**
 * One line of a checklist: tick box, title, a quieter line under it, and
 * whatever belongs on the right (an avatar, a chip, a quantity). Rows sit on
 * the page itself and are parted by a hairline.
 */
export const TaskRow = ({ title, subtitle, done, round, onToggle, onPress, onLongPress, right, last }) => {
  const styles = useStyles(makeStyles);
  return (
    <TouchableOpacity
      style={[styles.row, !last && styles.rowLine]}
      activeOpacity={0.85}
      onPress={onPress}
      onLongPress={onLongPress}
    >
      <TickBox done={done} round={round} onPress={onToggle} label={title} />
      <View style={styles.rowBody}>
        <Text style={[styles.rowTitle, done && styles.rowTitleDone]} numberOfLines={2}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.rowSub} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ? <View style={styles.rowRight}>{right}</View> : null}
    </TouchableOpacity>
  );
};

// A member's coloured initial, as on the right of a row.
export const Initial = ({ user, size = 28 }) => <Avatar name={user?.name} size={size} solid />;

// A small tinted chip: "Done ✓", "Today", "I'll bring".
export const Chip = ({ label, color, tint, onPress, accessibilityLabel }) => {
  const styles = useStyles(makeStyles);
  const body = (
    <View style={[styles.chip, { backgroundColor: tint }]}>
      <Text style={[styles.chipText, { color }]}>{label}</Text>
    </View>
  );
  if (!onPress) return body;
  return (
    <TouchableOpacity onPress={onPress} activeOpacity={0.75} hitSlop={HIT} accessibilityLabel={accessibilityLabel ?? label}>
      {body}
    </TouchableOpacity>
  );
};

// A raised card with the concept's border and corner.
export const Card = ({ children, style }) => {
  const styles = useStyles(makeStyles);
  return <View style={[styles.card, style]}>{children}</View>;
};

// The gradient pill that adds something: "+ Task", "+ Chore".
export const AddPill = ({ label, onPress, style, innerRef }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <TouchableOpacity
      ref={innerRef}
      style={[styles.addPill, style]}
      activeOpacity={0.9}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Add a ${String(label).toLowerCase()}`}
    >
      <LinearGradient colors={theme.gradient} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.addPillInner}>
        <Ionicons name="add" size={22} color="#04121C" />
        <Text style={styles.addPillText}>{label}</Text>
      </LinearGradient>
    </TouchableOpacity>
  );
};

const HIT = { top: 10, bottom: 10, left: 10, right: 10 };

const makeStyles = (theme) => {
  const look = tasksLook(theme);
  return StyleSheet.create({
    seg: { backgroundColor: look.seg, borderRadius: 18, padding: 5 },
    segRow: { flexDirection: 'row' },
    segScroll: { flexDirection: 'row' },
    segItem: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      height: 40,
      borderRadius: 13,
    },
    segItemFill: { flex: 1, paddingHorizontal: 4 },
    segItemScroll: { paddingHorizontal: 16 },
    segItemOn: { backgroundColor: look.segOn },
    segEmoji: { fontSize: 13 },
    segText: { color: theme.textMuted, fontSize: 14, fontWeight: '700', flexShrink: 1 },
    segTextOn: { color: theme.text },

    sectionLabel: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 22,
      marginBottom: 6,
    },
    sectionText: { flex: 1, color: theme.textMuted, fontSize: 12, fontWeight: '800', letterSpacing: 1.6 },
    sectionRight: { color: theme.textMuted, fontSize: 12, fontWeight: '800', letterSpacing: 1.4 },

    tick: {
      width: 26,
      height: 26,
      borderRadius: 8,
      borderWidth: 2,
      borderColor: theme.isDark ? '#3A424D' : '#A9B4C0',
      alignItems: 'center',
      justifyContent: 'center',
    },
    tickRound: { width: 28, height: 28, borderRadius: 14 },
    tickDone: { backgroundColor: look.greenFill, borderColor: look.greenFill },

    row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14 },
    rowLine: { borderBottomWidth: 1, borderBottomColor: look.line },
    rowBody: { flex: 1 },
    rowTitle: { color: theme.text, fontSize: 17, fontWeight: '600' },
    rowTitleDone: { color: theme.textMuted, textDecorationLine: 'line-through' },
    rowSub: { color: theme.textMuted, fontSize: 14, marginTop: 3 },
    rowRight: { marginLeft: 4, alignItems: 'flex-end' },

    chip: { borderRadius: 9, paddingHorizontal: 10, paddingVertical: 5 },
    chipText: { fontSize: 13, fontWeight: '800' },

    card: {
      backgroundColor: look.card,
      borderWidth: 1,
      borderColor: look.cardBorder,
      borderRadius: 22,
      paddingHorizontal: 16,
    },

    addPill: {
      borderRadius: 30,
      shadowColor: '#000',
      shadowOpacity: 0.35,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 6 },
      elevation: 8,
    },
    addPillInner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      height: 58,
      paddingLeft: 20,
      paddingRight: 24,
      borderRadius: 30,
    },
    addPillText: { color: '#04121C', fontSize: 18, fontWeight: '800' },
  });
};
