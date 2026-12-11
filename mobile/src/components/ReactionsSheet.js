import React from 'react';
import { View, Text, Modal, Pressable, TouchableOpacity, ScrollView, StyleSheet, Animated } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import useSheetDrag from '../hooks/useSheetDrag';
import Avatar from './Avatar';
import { radius, spacing, useStyles, useTheme } from '../theme';

/**
 * Who reacted to a message and with what (tapping the little emoji pill
 * under it). My own row can be tapped to take my reaction away.
 */
const ReactionsSheet = ({ visible, message, currentUserId, onRemoveMine, onClose }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const drag = useSheetDrag({ visible, onClose });
  const reactions = message?.reactions ?? [];
  // Mine first, then newest first.
  const rows = [...reactions].sort((a, b) => {
    const mineA = (a.user?._id ?? a.user) === currentUserId;
    const mineB = (b.user?._id ?? b.user) === currentUserId;
    if (mineA !== mineB) return mineA ? -1 : 1;
    return new Date(b.at ?? 0) - new Date(a.at ?? 0);
  });

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <Animated.View
          style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing.md) }, drag.sheetStyle]}
          {...drag.bodyProps}
        >
          <View style={styles.grabber} />
          <Text style={styles.title}>
            {rows.length === 1 ? '1 reaction' : `${rows.length} reactions`}
          </Text>
          <ScrollView style={styles.list} {...drag.listProps}>
            {rows.map((reaction) => {
              const id = reaction.user?._id ?? reaction.user;
              const mine = id === currentUserId;
              const name = mine ? 'You' : reaction.user?.name ?? 'Someone';
              return (
                <TouchableOpacity
                  key={`${id}`}
                  style={styles.row}
                  activeOpacity={mine ? 0.7 : 1}
                  disabled={!mine}
                  onPress={() => {
                    onClose();
                    onRemoveMine?.();
                  }}
                >
                  <Avatar name={reaction.user?.name ?? '?'} uri={reaction.user?.avatar} size={34} solid />
                  <View style={styles.who}>
                    <Text style={styles.name} numberOfLines={1}>
                      {name}
                    </Text>
                    {mine ? <Text style={styles.hint}>Tap to remove</Text> : null}
                  </View>
                  <Text style={styles.emoji}>{reaction.emoji}</Text>
                </TouchableOpacity>
              );
            })}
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
      maxHeight: '70%',
    },
    grabber: {
      alignSelf: 'center',
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: theme.overlayStrong,
      marginBottom: spacing.sm,
    },
    title: { color: theme.text, fontSize: 15, fontWeight: '700', paddingHorizontal: spacing.sm, marginBottom: spacing.sm },
    list: { flexGrow: 0 },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm },
    who: { flex: 1 },
    name: { color: theme.text, fontSize: 15, fontWeight: '600' },
    hint: { color: theme.textMuted, fontSize: 12, marginTop: 2 },
    emoji: { fontSize: 24 },
  });

export default ReactionsSheet;
