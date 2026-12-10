import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import EmojiIcon from './EmojiIcon';
import Svg, { Circle, G } from 'react-native-svg';
import { tasksLook } from './tasksUi';
import { categoryOf } from '../utils/spending';
import { groupTypeMeta } from '../utils/groupTypes';
import { useStyles, useTheme } from '../theme';

/**
 * The pieces the "Just me" money screens share, drawn as in the Just me
 * concept (Daizo_just_me_concept_v2): category tiles, the donut, the Just me
 * and group pills, thin bars, the round back button and the month switcher.
 */

// A category's line icon on a round tile tinted with its colour.
export const CategoryTile = ({ category, size = 38 }) => {
  const theme = useTheme();
  const meta = categoryOf(category);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: `${meta.color}29`,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {meta.icon ? (
        <Ionicons name={meta.icon} size={size * 0.47} color={theme.ink(meta.color)} />
      ) : (
        <Text style={{ fontSize: size * 0.45 }}>{meta.emoji}</Text>
      )}
    </View>
  );
};

/**
 * A ring split by value: parts [{ value, color }], drawn clockwise from the
 * top. `children` sits in the middle. An empty month is a plain grey ring.
 */
export const Donut = ({ parts, size = 150, thickness = 20, children }) => {
  const theme = useTheme();
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  const total = parts.reduce((sum, p) => sum + Math.max(0, p.value), 0);
  let offset = 0;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <G rotation={-90} origin={`${size / 2}, ${size / 2}`}>
          <Circle cx={size / 2} cy={size / 2} r={r} stroke={theme.overlay} strokeWidth={thickness} fill="none" />
          {total > 0
            ? parts.map((part, index) => {
                const length = (Math.max(0, part.value) / total) * c;
                const dash = (
                  <Circle
                    key={index}
                    cx={size / 2}
                    cy={size / 2}
                    r={r}
                    stroke={part.color}
                    strokeWidth={thickness}
                    fill="none"
                    strokeDasharray={`${length} ${c - length}`}
                    strokeDashoffset={-offset}
                  />
                );
                offset += length;
                return dash;
              })
            : null}
        </G>
      </Svg>
      {children}
    </View>
  );
};

// A thin rounded bar, `fraction` of it filled.
export const Bar = ({ fraction, color, height = 6, style }) => {
  const styles = useStyles(makeStyles);
  const width = `${Math.max(0, Math.min(1, fraction || 0)) * 100}%`;
  return (
    <View style={[styles.track, { height, borderRadius: height / 2 }, style]}>
      <View style={{ width, height, borderRadius: height / 2, backgroundColor: color }} />
    </View>
  );
};

/**
 * "Just me" (green) or the group a share came from (blue, with its emoji),
 * on the right of a spending row. `label` overrides the text.
 */
export const KindPill = ({ group, label, emoji }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const look = tasksLook(theme);
  const mine = !group;
  const text = label ?? (mine ? 'Just me' : group.name ?? 'Group');
  const mark = emoji ?? (mine ? null : groupTypeMeta(group.groupType).emoji);
  return (
    <View style={[styles.pill, styles.pillRow, { backgroundColor: mine ? look.greenTint : look.blueTint }]}>
      {mark ? <EmojiIcon emoji={mark} size={11} color={mine ? look.green : look.blue} /> : null}
      <Text style={[styles.pillText, { color: mine ? look.green : look.blue }]} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
};

// The round "‹" of the design's pushed screens.
export const BackButton = ({ onPress }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <TouchableOpacity
      style={styles.back}
      onPress={onPress}
      activeOpacity={0.8}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel="Back"
    >
      <Ionicons name="chevron-back" size={18} color={theme.text} />
    </TouchableOpacity>
  );
};

// "‹  🍔 Food / December 2026": back button, title, the line under it, and anything on the right.
export const BackHeader = ({ title, subtitle, emoji, onBack, right, style }) => {
  const styles = useStyles(makeStyles);
  return (
    <View style={[styles.header, style]}>
      <BackButton onPress={onBack} />
      <View style={styles.headerText}>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {emoji ? `${emoji} ` : ''}
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.headerSub} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
    </View>
  );
};

// A small round button with an emoji: 🎯 Budgets, ⏰ Reminders.
export const EmojiButton = ({ emoji, onPress, label }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <TouchableOpacity
      style={styles.emojiButton}
      onPress={onPress}
      activeOpacity={0.8}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <EmojiIcon emoji={emoji} size={19} color={theme.text} />
    </TouchableOpacity>
  );
};

// "‹   December 2026   ›". No going past `max` (this month).
export const MonthSwitcher = ({ title, onPrev, onNext, nextDisabled }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.months}>
      <TouchableOpacity style={styles.monthButton} onPress={onPrev} hitSlop={8} accessibilityLabel="Month before">
        <Ionicons name="chevron-back" size={16} color={theme.textMuted} />
      </TouchableOpacity>
      <Text style={styles.monthTitle}>{title}</Text>
      <TouchableOpacity
        style={[styles.monthButton, nextDisabled && styles.disabled]}
        onPress={onNext}
        disabled={nextDisabled}
        hitSlop={8}
        accessibilityLabel="Month after"
      >
        <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
      </TouchableOpacity>
    </View>
  );
};

const makeStyles = (theme) => {
  const look = tasksLook(theme);
  return StyleSheet.create({
    track: { width: '100%', backgroundColor: theme.overlay, overflow: 'hidden' },
    pill: { borderRadius: 7, paddingHorizontal: 7, paddingVertical: 3, maxWidth: 130 },
    pillText: { fontSize: 11, fontWeight: '800', flexShrink: 1 },
    pillRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    back: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: look.pill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 6, paddingBottom: 10 },
    headerText: { flex: 1 },
    headerTitle: { color: theme.text, fontSize: 18, fontWeight: '800' },
    headerSub: { color: theme.textMuted, fontSize: 12, fontWeight: '600', marginTop: 1 },
    emojiButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: look.pill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emojiButtonText: { fontSize: 17 },
    months: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
    monthButton: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: look.pill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    disabled: { opacity: 0.35 },
    monthTitle: { color: theme.text, fontSize: 15, fontWeight: '800' },
  });
};
