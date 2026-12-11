import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, FlatList, StyleSheet, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { spacing, useStyles, useTheme } from '../theme';
import GifPicker from './GifPicker';

/**
 * Emoji picker for the chat composer, shown in place of the keyboard (like
 * WhatsApp). Tapping an emoji calls onPick(emoji); the last ones used come
 * first under "Recent". Category tabs use the app's line icons.
 *
 * The Emoji / GIF switch along the bottom swaps in the GIF picker.
 *
 * props: height, onPick(emoji), onBackspace(), onPickGif(gif), onGifSearchFocus(focused),
 *        emojiOnly (no GIF switch: picking a reaction); no delete key without onBackspace
 */

const RECENT_KEY = 'daizo.emoji.recent';
const RECENT_MAX = 24;

const list = (text) => text.split(' ').filter(Boolean);

const CATEGORIES = [
  {
    key: 'smileys',
    icon: 'happy-outline',
    emoji: list(
      '😀 😃 😄 😁 😆 😅 😂 🤣 🥲 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😗 😙 😚 😋 😛 😝 😜 🤪 🤨 🧐 🤓 😎 🥸 🤩 🥳 😏 😒 😞 😔 😟 😕 🙁 😣 😖 😫 😩 🥺 😢 😭 😤 😠 😡 🤬 🤯 😳 🥵 🥶 😱 😨 😰 😥 😓 🤗 🤔 🫣 🤭 🫢 🤫 🤥 😶 😐 😑 😬 🙄 😯 😦 😧 😮 😲 🥱 😴 🤤 😪 😵 🤐 🥴 🤢 🤮 🤧 😷 🤒 🤕 🤑 🤠 😈 👿 👻 💀 🤡 💩 🤖 👽 😺 😸 😹 😻 😼 😽 🙀 😿 😾'
    ),
  },
  {
    key: 'people',
    icon: 'hand-left-outline',
    emoji: list(
      '👋 🤚 🖐 ✋ 🖖 👌 🤌 🤏 ✌️ 🤞 🫰 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 🫶 👐 🤲 🤝 🙏 ✍️ 💅 🤳 💪 🦵 🦶 👂 👃 🧠 👀 👁 👅 👄 👶 🧒 👦 👧 🧑 👨 👩 🧓 👴 👵 🙋 🙆 🙅 🤷 🤦 🙇 💁 🧘 🏃 🚶 💃 🕺 👯 🧑‍🤝‍🧑 👫 👬 👭 💏 💑 👪'
    ),
  },
  {
    key: 'hearts',
    icon: 'heart-outline',
    emoji: list(
      '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💟 ✨ ⭐ 🌟 💫 🔥 💥 💯 ✅ ❌ ❗ ❓ ‼️ ⁉️ 💤 💬 💭 🎉 🎊 🎈 🎁 🏆 🥇 🥈 🥉 🎯 🙌 👑 💎 💰 💸 💵 🪙 📈 📉'
    ),
  },
  {
    key: 'food',
    icon: 'fast-food-outline',
    emoji: list(
      '🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🫐 🍈 🍒 🍑 🥭 🍍 🥥 🥝 🍅 🥑 🍆 🥔 🥕 🌽 🌶 🥒 🥬 🥦 🧄 🧅 🍄 🥜 🍞 🥐 🥖 🥨 🧀 🥚 🍳 🥞 🧇 🥓 🍗 🍖 🌭 🍔 🍟 🍕 🥪 🌮 🌯 🥗 🍝 🍜 🍲 🍛 🍣 🍱 🥟 🍤 🍙 🍚 🍘 🍥 🍢 🍡 🍧 🍨 🍦 🥧 🧁 🍰 🎂 🍮 🍭 🍬 🍫 🍿 🍩 🍪 ☕ 🍵 🧃 🥤 🧋 🍺 🍻 🥂 🍷 🥃 🍸 🍹'
    ),
  },
  {
    key: 'travel',
    icon: 'airplane-outline',
    emoji: list(
      '🚗 🚕 🚙 🚌 🚎 🏎 🚓 🚑 🚒 🛻 🚚 🛵 🏍 🚲 🛴 🚨 🚆 🚄 🚅 🚇 🚊 🚉 ✈️ 🛫 🛬 🚁 🛳 ⛴ 🚤 ⛵ 🚀 🛸 🗺 🧭 🏔 ⛰ 🌋 🏕 🏖 🏜 🏝 🏞 🏟 🏛 🏗 🏘 🏠 🏡 🏢 🏨 🏪 🏫 🏰 🗼 🗽 ⛪ 🕌 🛕 ⛩ 🌅 🌄 🌇 🌆 🌃 🌉 🎡 🎢 🎠 ⛱ 🧳 🎒 🌞 🌙 ⛅ 🌧 ⛈ ❄️ ☃️ 🌈 🌊'
    ),
  },
  {
    key: 'activities',
    icon: 'football-outline',
    emoji: list(
      '⚽ 🏀 🏈 ⚾ 🎾 🏐 🏉 🎱 🏓 🏸 🏏 🏑 🥊 🥋 ⛳ 🏹 🎣 🤿 🎽 🛹 ⛸ 🎿 🏂 🏋️ 🤸 🧗 🚴 🏊 🏄 🧘 🎮 🎲 ♟ 🧩 🎨 🎬 🎤 🎧 🎼 🎹 🥁 🎷 🎺 🎸 🎻 🎳 🎭 🎫 🎟'
    ),
  },
  {
    key: 'objects',
    icon: 'bulb-outline',
    emoji: list(
      '⌚ 📱 💻 ⌨️ 🖥 🖨 📷 📸 📹 🎥 📞 ☎️ 📺 📻 ⏰ ⏳ 🔋 🔌 💡 🔦 🕯 🧯 🛒 🛍 🎀 📦 📫 ✉️ 📝 📅 📆 📌 📍 📎 ✂️ 🖊 ✏️ 📚 📖 🔒 🔑 🗝 🔨 🛠 🔧 🧰 🧲 💊 💉 🩺 🧴 🧼 🪥 🛏 🛋 🚪 🪑 🚿 🛁 🧺 🧹'
    ),
  },
];

const TABS = [{ key: 'recent', icon: 'time-outline' }, ...CATEGORIES];

const EmojiPanel = ({ height = 280, onPick, onBackspace, onPickGif, onGifSearchFocus, emojiOnly = false }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const { width } = useWindowDimensions();
  const [recent, setRecent] = useState([]);
  const [tab, setTab] = useState('smileys');
  const [mode, setMode] = useState('emoji'); // emoji | gif

  useEffect(() => {
    AsyncStorage.getItem(RECENT_KEY)
      .then((raw) => {
        const saved = raw ? JSON.parse(raw) : [];
        if (Array.isArray(saved) && saved.length) {
          setRecent(saved);
          setTab('recent');
        }
      })
      .catch(() => {});
  }, []);

  const columns = Math.max(7, Math.floor(width / 46));
  const cell = width / columns;

  const data = useMemo(() => {
    if (tab === 'recent') return recent;
    return CATEGORIES.find((c) => c.key === tab)?.emoji ?? [];
  }, [tab, recent]);

  const pick = (emoji) => {
    onPick?.(emoji);
    const next = [emoji, ...recent.filter((e) => e !== emoji)].slice(0, RECENT_MAX);
    setRecent(next);
    AsyncStorage.setItem(RECENT_KEY, JSON.stringify(next)).catch(() => {});
  };

  const modeSwitch = (
    <View style={styles.modes}>
      {[
        { key: 'emoji', label: 'Emoji', icon: 'happy-outline' },
        { key: 'gif', label: 'GIF', icon: 'images-outline' },
      ].map((m) => (
        <TouchableOpacity
          key={m.key}
          style={[styles.mode, mode === m.key && styles.modeActive]}
          onPress={() => setMode(m.key)}
          activeOpacity={0.7}
        >
          <Ionicons name={m.icon} size={15} color={mode === m.key ? '#04121C' : theme.textMuted} />
          <Text style={[styles.modeText, mode === m.key && styles.modeTextActive]}>{m.label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );

  if (mode === 'gif') {
    return (
      <View style={[styles.panel, { height }]}>
        <GifPicker onPick={onPickGif} onSearchFocus={onGifSearchFocus} />
        {modeSwitch}
      </View>
    );
  }

  return (
    <View style={[styles.panel, { height }]}>
      <View style={styles.tabs}>
        {TABS.map((t) => (
          <TouchableOpacity
            key={t.key}
            style={[styles.tab, tab === t.key && styles.tabActive]}
            onPress={() => setTab(t.key)}
            activeOpacity={0.7}
          >
            <Ionicons name={t.icon} size={18} color={tab === t.key ? theme.accentGreen : theme.textMuted} />
          </TouchableOpacity>
        ))}
        {onBackspace ? (
          <TouchableOpacity style={styles.tab} onPress={onBackspace} activeOpacity={0.7} accessibilityLabel="Delete">
            <Ionicons name="backspace-outline" size={19} color={theme.textMuted} />
          </TouchableOpacity>
        ) : null}
      </View>
      {data.length === 0 ? (
        <Text style={styles.empty}>Emoji you use will show up here.</Text>
      ) : (
        <FlatList
          key={`${tab}-${columns}`}
          style={{ flex: 1 }}
          data={data}
          numColumns={columns}
          keyExtractor={(item, i) => `${item}-${i}`}
          keyboardShouldPersistTaps="always"
          renderItem={({ item }) => (
            <TouchableOpacity
              style={[styles.cell, { width: cell, height: cell }]}
              onPress={() => pick(item)}
              activeOpacity={0.6}
            >
              <Text style={styles.emoji}>{item}</Text>
            </TouchableOpacity>
          )}
        />
      )}
      {!emojiOnly && modeSwitch}
    </View>
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    panel: { backgroundColor: theme.composer, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
    tabs: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.border,
    },
    tab: { flex: 1, alignItems: 'center', paddingVertical: 10, borderBottomWidth: 2, borderBottomColor: 'transparent' },
    tabActive: { borderBottomColor: theme.accentGreen },
    cell: { alignItems: 'center', justifyContent: 'center' },
    emoji: { fontSize: 28 },
    empty: { flex: 1, color: theme.textMuted, fontSize: 13, textAlign: 'center', marginTop: spacing.xl },
    modes: {
      flexDirection: 'row',
      justifyContent: 'center',
      gap: spacing.sm,
      paddingVertical: 6,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.border,
    },
    mode: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: spacing.md, paddingVertical: 5, borderRadius: 14 },
    modeActive: { backgroundColor: theme.accentFill },
    modeText: { color: theme.textMuted, fontSize: 13, fontWeight: '700' },
    modeTextActive: { color: '#04121C' },
  });

export default EmojiPanel;
