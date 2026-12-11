import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  Modal,
  Pressable,
  ScrollView,
  ActivityIndicator,
  StyleSheet,
  Animated,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import useSheetDrag from '../hooks/useSheetDrag';
import Avatar from './Avatar';
import { radius, spacing, useStyles, useTheme } from '../theme';
import { formatDateTime, formatTime } from '../utils/format';
import { messageSnippet } from '../utils/attachments';
import { fetchMessageInfo } from '../api/chat.api';
import { READ_TICK_COLOR } from './ChatMessage';

const when = (at) => {
  const date = new Date(at);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  return sameDay ? `Today at ${formatTime(date)}` : formatDateTime(date);
};

/**
 * Message info, for one of my own messages (as on WhatsApp): who has read it
 * and when, whose phone has it but who has not read it yet, and whose phone
 * it has not reached. Opened from the long-press sheet's "Info".
 */
const MessageInfoSheet = ({ visible, groupId, message, onClose }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const drag = useSheetDrag({ visible, onClose });
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!visible || !message?._id) return undefined;
    let live = true;
    setInfo(null);
    setError(null);
    fetchMessageInfo(groupId, message._id)
      .then((data) => live && setInfo(data))
      .catch((err) => live && setError(err.message || 'Could not load message info'));
    return () => {
      live = false;
    };
  }, [visible, groupId, message?._id]);

  const section = (title, icon, color, rows, withTime) =>
    rows.length ? (
      <View style={styles.section}>
        <View style={styles.sectionHead}>
          <Ionicons name={icon} size={16} color={color} />
          <Text style={styles.sectionTitle}>{title}</Text>
        </View>
        {rows.map((row) => (
          <View key={row.user._id} style={styles.row}>
            <Avatar name={row.user.name} uri={row.user?.avatar} size={32} solid />
            <View style={styles.who}>
              <Text style={styles.name} numberOfLines={1}>
                {row.user.name}
              </Text>
              {withTime && row.at ? <Text style={styles.time}>{when(row.at)}</Text> : null}
            </View>
          </View>
        ))}
      </View>
    ) : null;

  let body;
  if (error) body = <Text style={styles.note}>{error}</Text>;
  else if (!info) body = <ActivityIndicator style={styles.loading} color={theme.textMuted} />;
  else if (!info.recorded) {
    body = <Text style={styles.note}>Who has read it is only kept for messages sent after this update.</Text>;
  } else if (!info.read.length && !info.delivered.length && !info.waiting.length) {
    body = <Text style={styles.note}>Nobody else was in the group when this was sent.</Text>;
  } else {
    body = (
      <>
        {section('Read by', 'checkmark-done', READ_TICK_COLOR, info.read, true)}
        {section('Delivered to', 'checkmark-done', theme.textMuted, info.delivered, true)}
        {section('Not delivered yet', 'checkmark', theme.textMuted, info.waiting, false)}
      </>
    );
  }

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <Animated.View
          style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing.md) }, drag.sheetStyle]}
          {...drag.bodyProps}
        >
          <View style={styles.grabber} />
          <Text style={styles.title}>Message info</Text>
          {message ? (
            <Text style={styles.preview} numberOfLines={3}>
              {messageSnippet(message)}
            </Text>
          ) : null}
          <ScrollView style={styles.list} {...drag.listProps}>
            {body}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
    sheet: {
      backgroundColor: theme.card2,
      borderTopLeftRadius: radius.lg + 8,
      borderTopRightRadius: radius.lg + 8,
      borderWidth: 1,
      borderColor: theme.border,
      paddingHorizontal: spacing.md,
      paddingTop: spacing.sm,
      maxHeight: '80%',
    },
    grabber: {
      alignSelf: 'center',
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: theme.overlayStrong,
      marginBottom: spacing.sm,
    },
    title: { color: theme.text, fontSize: 16, fontWeight: '700', paddingHorizontal: spacing.sm },
    preview: {
      color: theme.textMuted,
      fontSize: 13,
      lineHeight: 18,
      paddingHorizontal: spacing.sm,
      paddingTop: spacing.xs,
      paddingBottom: spacing.sm,
      borderBottomWidth: 1,
      borderBottomColor: theme.border,
    },
    list: { flexGrow: 0 },
    loading: { marginVertical: spacing.xl },
    note: { color: theme.textMuted, fontSize: 14, lineHeight: 20, padding: spacing.md, textAlign: 'center' },
    section: { paddingTop: spacing.md },
    sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: spacing.sm, marginBottom: spacing.xs },
    sectionTitle: { color: theme.textMuted, fontSize: 12, fontWeight: '700', letterSpacing: 0.4, textTransform: 'uppercase' },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm },
    who: { flex: 1 },
    name: { color: theme.text, fontSize: 15, fontWeight: '600' },
    time: { color: theme.textMuted, fontSize: 12, marginTop: 2 },
  });

export default MessageInfoSheet;
