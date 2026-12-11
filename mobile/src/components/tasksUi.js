import React, { useCallback, useEffect, useRef } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import Avatar from './Avatar';
import EmojiIcon from './EmojiIcon';
import { useStyles, useTheme } from '../theme';

/**
 * The pieces the Tasks screens share, drawn as in the Tasks concept
 * (Daizo_tasks_concept_v1): the green accent, raised cards with a hairline
 * border, the segmented tab bar, small-caps section labels, checklist rows
 * and the gradient "+ Task" pill.
 */

// The Tasks screens draw with the app's own palette (the same teal, cards and
// borders as Home, Groups and Expenses), so they feel like one app. Only the
// status colours (orange, blue, red, amber) have no palette name.
export const tasksLook = (theme) => ({
  // Teal as text and icons / as a fill (dark ink on top) / as a card tint.
  green: theme.accentGreen,
  greenFill: theme.accentFill,
  greenTint: theme.isDark ? 'rgba(0,196,208,0.12)' : 'rgba(14,124,131,0.10)',
  greenBorder: theme.accentGreen,
  ink: '#04121C',
  card: theme.surface,
  cardBorder: theme.border,
  seg: theme.surface,
  segOn: theme.overlayStrong,
  line: theme.overlay,
  pill: theme.overlay,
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
 * The segmented bar: one raised segment for the tab that is showing. Every
 * name is shown in full: when the tabs fit they share the width, and when
 * they do not the bar scrolls sideways, keeping the chosen tab in view.
 *   items: [{ key, label, emoji? }]
 */
export const SegmentedTabs = ({ items, value, onChange, style }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const scroller = useRef(null);
  const width = useRef(0);
  const offset = useRef(0);
  // Where each tab sits in the strip, to bring the chosen one into view.
  const places = useRef({});

  const show = useCallback((key, animated = true) => {
    const place = places.current[key];
    if (!place || !width.current) return;
    const edge = 24;
    let next = null;
    if (place.x - edge < offset.current) next = place.x - edge;
    else if (place.x + place.width + edge > offset.current + width.current) {
      next = place.x + place.width + edge - width.current;
    }
    if (next != null) scroller.current?.scrollTo({ x: Math.max(0, next), animated });
  }, []);

  // Chosen from outside (the + button's list, a reopened screen): scroll to it.
  useEffect(() => {
    show(value);
  }, [value, show]);

  return (
    <View style={[styles.seg, style]} onLayout={(e) => (width.current = e.nativeEvent.layout.width - 10)}>
      <ScrollView
        ref={scroller}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.segScroll}
        onScroll={(e) => (offset.current = e.nativeEvent.contentOffset.x)}
        scrollEventThrottle={32}
      >
        {items.map((item) => {
          const on = item.key === value;
          return (
            <TouchableOpacity
              key={item.key}
              style={[styles.segItem, on && styles.segItemOn]}
              activeOpacity={0.8}
              onLayout={(e) => {
                const { x, width: w } = e.nativeEvent.layout;
                places.current[item.key] = { x, width: w };
                if (on) show(item.key, false);
              }}
              onPress={() => {
                onChange?.(item.key);
                show(item.key);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={item.label}
            >
              {item.icon ? (
                <Ionicons name={item.icon} size={14} color={on ? theme.text : theme.textMuted} />
              ) : item.emoji ? (
                <EmojiIcon emoji={item.emoji} size={14} color={on ? theme.text : theme.textMuted} />
              ) : null}
              <Text style={[styles.segText, on && styles.segTextOn]} numberOfLines={1}>
                {item.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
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
export const Initial = ({ user, size = 28 }) => <Avatar name={user?.name} uri={user?.avatar} size={size} solid />;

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
    seg: { backgroundColor: look.seg, borderRadius: 14, padding: 4 },
    // flexGrow: tabs that fit share the whole width; tabs that do not scroll.
    segScroll: { flexDirection: 'row', flexGrow: 1 },
    segItem: {
      flexGrow: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      height: 34,
      borderRadius: 10,
      paddingHorizontal: 12,
    },
    segItemOn: { backgroundColor: look.segOn },
    segEmoji: { fontSize: 13 },
    // No shrinking: a name is never cut short ("Bef…").
    // Same size as the group's top tabs (Chat, Expenses, Tasks...).
    segText: { color: theme.textMuted, fontSize: 13, fontWeight: '600' },
    segTextOn: { color: theme.text },

    sectionLabel: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 18,
      marginBottom: 4,
    },
    sectionText: { flex: 1, color: theme.textMuted, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
    sectionRight: { color: theme.textMuted, fontSize: 12, fontWeight: '800', letterSpacing: 1.4 },

    tick: {
      width: 22,
      height: 22,
      borderRadius: 7,
      borderWidth: 2,
      borderColor: theme.isDark ? '#3A424D' : '#A9B4C0',
      alignItems: 'center',
      justifyContent: 'center',
    },
    tickRound: { width: 24, height: 24, borderRadius: 12 },
    tickDone: { backgroundColor: look.greenFill, borderColor: look.greenFill },

    // Same type sizes and spacing as the expense rows, so every list looks alike.
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
    rowLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border },
    rowBody: { flex: 1 },
    rowTitle: { color: theme.text, fontSize: 15, fontWeight: '700' },
    rowTitleDone: { color: theme.textMuted, textDecorationLine: 'line-through' },
    rowSub: { color: theme.textMuted, fontSize: 12, marginTop: 3 },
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
