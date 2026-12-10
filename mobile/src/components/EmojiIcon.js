import React from 'react';
import { Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

// The emoji the task and spending screens were designed with, drawn instead
// as the app's own line icons (Ionicons, one colour), so they match Home,
// Groups and Expenses. An emoji with no icon here is drawn as it is.
const ICONS = {
  // Task lists
  '\u{1F4DD}': 'checkbox-outline',
  '\u{1F6D2}': 'cart-outline',
  '\u{1F9F9}': 'sparkles-outline',
  '\u{1F4A1}': 'receipt-outline',
  '\u{1F527}': 'construct-outline',
  '\u{1F331}': 'leaf-outline',
  '✅': 'clipboard-outline',
  '\u{1F392}': 'bag-outline',
  '\u{1F4CD}': 'map-outline',
  '\u{1F4BC}': 'briefcase-outline',
  '\u{1F4CB}': 'list-outline',
  // People, alerts, priorities, form lines
  '\u{1F64B}': 'person-outline',
  '\u{1F465}': 'people-outline',
  '\u{1F464}': 'person-add-outline',
  '⏰': 'alarm-outline',
  '⏱': 'timer-outline',
  '\u{1F514}': 'notifications-outline',
  '\u{1F515}': 'notifications-off-outline',
  '\u{1F525}': 'arrow-up-circle-outline',
  '\u{1F538}': 'remove-circle-outline',
  '\u{1F539}': 'arrow-down-circle-outline',
  '\u{1F4C5}': 'calendar-outline',
  '\u{1F501}': 'repeat-outline',
  '\u{1F3AF}': 'pie-chart-outline',
  '\u{1F4B0}': 'wallet-outline',
  '\u{1F6CD}': 'bag-handle-outline',
  '\u{1F3D6}': 'airplane-outline',
  // Kinds of group (same icons as the Groups tabs)
  '✈': 'airplane',
  '\u{1F3E0}': 'home',
  '\u{1F46A}': 'heart-circle',
  '\u{1F491}': 'heart',
  '\u{1F389}': 'calendar',
  '\u{1F4DA}': 'school',
  '\u{1F3CB}': 'flame',
};

const clean = (emoji) => String(emoji ?? '').replace(/[️‍]/g, '').trim();

/** The Ionicons name for an emoji, or null when it has none. */
export const iconForEmoji = (emoji) => ICONS[clean(emoji)] ?? null;

/** An emoji drawn as a line icon (or as itself when there is no icon for it). */
const EmojiIcon = ({ emoji, size = 15, color, style }) => {
  const name = iconForEmoji(emoji);
  if (name) return <Ionicons name={name} size={size} color={color} style={style} />;
  return <Text style={[{ fontSize: size }, style]}>{emoji}</Text>;
};

export default EmojiIcon;
