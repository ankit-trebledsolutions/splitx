import React from 'react';
import { Animated, Modal, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { tasksLook } from './tasksUi';
import useSheetDrag from '../hooks/useSheetDrag';
import useSheetBottom from '../hooks/useSheetBottom';
import { groupTypeMeta } from '../utils/groupTypes';
import { listMeta } from '../utils/taskLists';
import { spacing, useStyles, useTheme } from '../theme';

const WORDS = {
  expense: {
    justMe: 'Only in My spending. Nobody else sees it',
    or: 'Or split with a group',
  },
  task: {
    justMe: 'Only you can see it. Nobody else is reminded',
    or: 'Or add to a group',
  },
};

// "3 members" under a group for an expense; its lists for a task ("Groceries · Chores · Bills").
const groupLine = (group, kind) => {
  if (kind === 'task' && group.lists?.length) {
    return group.lists.map((key) => listMeta(key).label).join(' · ');
  }
  const count = group.members?.length ?? group.memberCount ?? 0;
  return `${count} member${count === 1 ? '' : 's'}`;
};

/**
 * "Who is this for?" (Just me module, design screens 4 and 11): the one
 * question behind every "+ Add" and "+ Task". "Just me" is first and always
 * works, with or without groups; a group opens that group's own add flow, so
 * splitting and group tasks work exactly as before.
 *
 *   kind      'expense' | 'task' (only the words differ)
 *   groups    the person's groups, newest activity first
 *   onJustMe()   onGroup(group)   onClose()
 */
const WhoIsThisForSheet = ({ visible, kind = 'expense', groups = [], onClose, onJustMe, onGroup }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const look = tasksLook(theme);
  const drag = useSheetDrag({ visible, onClose });
  const bottom = useSheetBottom(spacing.lg);
  const words = WORDS[kind] ?? WORDS.expense;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        {/* Behind the sheet, not around it, so the list inside keeps slow drags. */}
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
        <Animated.View style={[styles.sheet, { paddingBottom: bottom }, drag.sheetStyle]}>
          <View {...drag.handleProps}>
            <View style={styles.grabber} />
            <Text style={styles.title}>Who is this for?</Text>
          </View>

          <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
            <TouchableOpacity
              style={styles.justMe}
              activeOpacity={0.85}
              onPress={onJustMe}
              accessibilityRole="button"
              accessibilityLabel={`Just me. ${words.justMe}`}
            >
              <View style={styles.tile}>
                <Text style={styles.tileEmoji}>{'\u{1F64B}'}</Text>
              </View>
              <View style={styles.body}>
                <Text style={styles.name}>Just me</Text>
                <Text style={styles.line}>{words.justMe}</Text>
              </View>
              <View style={[styles.dot, { backgroundColor: look.greenFill }]} />
            </TouchableOpacity>

            {groups.length ? <Text style={styles.label}>{words.or}</Text> : null}
            {groups.map((group) => (
              <TouchableOpacity
                key={group._id}
                style={styles.row}
                activeOpacity={0.85}
                onPress={() => onGroup(group)}
                accessibilityRole="button"
                accessibilityLabel={group.name}
              >
                <View style={styles.tile}>
                  <Text style={styles.tileEmoji}>{groupTypeMeta(group.groupType).emoji}</Text>
                </View>
                <View style={styles.body}>
                  <Text style={styles.name} numberOfLines={1}>
                    {group.name}
                  </Text>
                  <Text style={styles.line} numberOfLines={1}>
                    {groupLine(group, kind)}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
              </TouchableOpacity>
            ))}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
};

const makeStyles = (theme) => {
  const look = tasksLook(theme);
  return StyleSheet.create({
    backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.65)' },
    sheet: {
      maxHeight: '82%',
      backgroundColor: theme.isDark ? '#0F1217' : '#FFFFFF',
      borderTopLeftRadius: 32,
      borderTopRightRadius: 32,
      borderWidth: 1,
      borderColor: look.cardBorder,
      paddingHorizontal: 20,
    },
    grabber: {
      alignSelf: 'center',
      width: 40,
      height: 5,
      borderRadius: 3,
      backgroundColor: theme.isDark ? '#3A424D' : '#CBD5E1',
      marginTop: 12,
      marginBottom: 18,
    },
    title: { color: theme.text, fontSize: 26, fontWeight: '800', marginBottom: 14 },
    list: { flexGrow: 0 },
    justMe: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      borderRadius: 20,
      borderWidth: 1.5,
      borderColor: look.greenBorder,
      backgroundColor: look.greenTint,
      paddingHorizontal: 16,
      paddingVertical: 14,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: look.cardBorder,
      backgroundColor: look.card,
      paddingHorizontal: 16,
      paddingVertical: 14,
      marginBottom: 12,
    },
    tile: {
      width: 48,
      height: 48,
      borderRadius: 14,
      backgroundColor: theme.isDark ? '#1E2228' : '#EEF2F6',
      alignItems: 'center',
      justifyContent: 'center',
    },
    tileEmoji: { fontSize: 22 },
    body: { flex: 1 },
    name: { color: theme.text, fontSize: 18, fontWeight: '700' },
    line: { color: theme.textMuted, fontSize: 14, lineHeight: 20, marginTop: 2 },
    dot: { width: 10, height: 10, borderRadius: 5 },
    label: {
      color: theme.textMuted,
      fontSize: 12,
      fontWeight: '800',
      letterSpacing: 1.6,
      textTransform: 'uppercase',
      marginTop: 22,
      marginBottom: 10,
    },
  });
};

export default WhoIsThisForSheet;
