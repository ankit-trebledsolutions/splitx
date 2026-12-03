import React, { useMemo, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import MemberAvatars from '../../../components/MemberAvatars';
import AppAlert from '../../../components/AppAlert';
import PlainList from './PlainList';
import { STAGES } from '../../../utils/taskLists';
import { radius, spacing, useStyles, useTheme } from '../../../theme';
import { formatDateTime } from '../../../utils/format';

const PRIORITY = {
  high: { label: 'High', color: '#F87171' },
  med: { label: 'Med', color: '#F5B342' },
  low: { label: 'Low', color: '#17E695' },
};

// Room kept clear under the columns for the + button.
const BOARD_PADDING = 100;

const VIEWS = [
  { key: 'board', label: 'Board' },
  { key: 'list', label: 'List' },
  { key: 'mine', label: 'My tasks' },
];

// The column a card sits in. A card from before boards existed has no stage:
// it goes by whether it is done.
export const stageOf = (task) => task.stage ?? (task.status === 'done' ? 'done' : 'todo');

const isMine = (task, userId) =>
  (task.assignees ?? []).some((user) => String(user?._id ?? user) === String(userId));

/**
 * A work group's tasks as a board of three columns, a plain list, or only the
 * cards assigned to me. A card changes column from its "Move to" menu (the
 * arrows button, or a long press): moving it to Done marks the task done.
 */
const WorkBoard = ({ tasks, currentUserId, onToggle, onOpenTask, onMove }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const { width } = useWindowDimensions();
  const [view, setView] = useState('board');
  // A sideways scroll view grows as tall as its tallest column, so a long
  // column would run off the screen: each is held to the room there is.
  const [boardHeight, setBoardHeight] = useState(0);

  const columns = useMemo(
    () => STAGES.map((stage) => ({ ...stage, cards: tasks.filter((task) => stageOf(task) === stage.key) })),
    [tasks]
  );
  const mine = useMemo(() => tasks.filter((task) => isMine(task, currentUserId)), [tasks, currentUserId]);

  const openMoveMenu = (task) => {
    const current = stageOf(task);
    AppAlert.alert(
      'Move to',
      task.title,
      [
        ...STAGES.filter((stage) => stage.key !== current).map((stage) => ({
          text: stage.label,
          onPress: () => onMove?.(task, stage.key),
        })),
        { text: 'Cancel', style: 'cancel' },
      ]
    );
  };

  const switcher = (
    <View style={styles.switcher}>
      {VIEWS.map((item) => {
        const active = view === item.key;
        return (
          <TouchableOpacity
            key={item.key}
            style={[styles.switchItem, active && styles.switchItemActive]}
            activeOpacity={0.8}
            onPress={() => setView(item.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
          >
            <Text style={[styles.switchText, active && styles.switchTextActive]}>{item.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );

  if (view !== 'board') {
    return (
      <PlainList
        tasks={view === 'mine' ? mine : tasks}
        currentUserId={currentUserId}
        onToggle={onToggle}
        onOpenTask={onOpenTask}
        header={switcher}
        emptyText={view === 'mine' ? 'Nothing is assigned to you here.' : 'No cards yet. Tap + to add the first one.'}
      />
    );
  }

  const columnWidth = Math.min(Math.round(width * 0.78), 320);

  const renderCard = (task) => {
    const priority = PRIORITY[task.priority] ?? PRIORITY.med;
    const subtasks = task.subtasks ?? [];
    const subtasksDone = subtasks.filter((subtask) => subtask.done).length;
    const done = stageOf(task) === 'done';
    return (
      <TouchableOpacity
        key={task._id}
        style={styles.card}
        activeOpacity={0.85}
        onPress={() => onOpenTask?.(task)}
        onLongPress={() => openMoveMenu(task)}
        delayLongPress={350}
      >
        <View style={styles.cardTop}>
          <View style={[styles.priorityChip, { backgroundColor: `${priority.color}22` }]}>
            <Text style={[styles.priorityText, { color: priority.color }]}>{priority.label}</Text>
          </View>
          <TouchableOpacity
            style={styles.moveButton}
            hitSlop={styles.hitSlop}
            onPress={() => openMoveMenu(task)}
            accessibilityLabel={`Move ${task.title} to another column`}
          >
            <Ionicons name="swap-horizontal" size={16} color={theme.textMuted} />
          </TouchableOpacity>
        </View>
        <Text style={[styles.cardTitle, done && styles.cardTitleDone]} numberOfLines={3}>
          {task.title}
        </Text>
        {task.activeTimer?.userId ? (
          <Text style={styles.working} numberOfLines={1}>
            {String(task.activeTimer.userId._id ?? task.activeTimer.userId) === String(currentUserId)
              ? 'You are working on this'
              : `${task.activeTimer.userId.name ?? 'Someone'} is working on this`}
          </Text>
        ) : null}
        <View style={styles.cardBottom}>
          <View style={styles.cardMeta}>
            {task.dueAt ? (
              <View style={styles.metaItem}>
                <Ionicons name="calendar-outline" size={12} color={theme.textMuted} />
                <Text style={styles.metaText}>{formatDateTime(task.dueAt)}</Text>
              </View>
            ) : null}
            {task.alert ? (
              <Ionicons
                name={task.alert.kind === 'timer' ? 'timer-outline' : 'alarm-outline'}
                size={13}
                color={theme.accentGreen}
              />
            ) : null}
            {subtasks.length ? (
              <View style={styles.metaItem}>
                <Ionicons name="checkbox-outline" size={12} color={theme.textMuted} />
                <Text style={styles.metaText}>
                  {subtasksDone}/{subtasks.length}
                </Text>
              </View>
            ) : null}
          </View>
          {task.assignees?.length ? <MemberAvatars users={task.assignees} size={20} max={3} /> : null}
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.fill}>
      <View style={styles.switcherPad}>{switcher}</View>
      <ScrollView
        horizontal
        style={styles.fill}
        onLayout={(event) => setBoardHeight(event.nativeEvent.layout.height)}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.board}
        snapToInterval={columnWidth + spacing.sm}
        decelerationRate="fast"
      >
        {columns.map((column) => (
          <View
            key={column.key}
            style={[styles.column, { width: columnWidth }, boardHeight ? { maxHeight: boardHeight - BOARD_PADDING } : null]}
          >
            <View style={styles.columnHeader}>
              <Text style={styles.columnTitle}>{column.label}</Text>
              <View style={styles.columnCount}>
                <Text style={styles.columnCountText}>{column.cards.length}</Text>
              </View>
            </View>
            <ScrollView
              style={styles.columnScroll}
              showsVerticalScrollIndicator={false}
              nestedScrollEnabled
              contentContainerStyle={styles.columnBody}
            >
              {column.cards.length ? (
                column.cards.map(renderCard)
              ) : (
                <Text style={styles.columnEmpty}>
                  {column.key === 'todo' ? 'Tap + to add a card' : 'Nothing here yet'}
                </Text>
              )}
            </ScrollView>
          </View>
        ))}
      </ScrollView>
    </View>
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    fill: { flex: 1 },
    hitSlop: { top: 10, bottom: 10, left: 10, right: 10 },
    switcherPad: { paddingHorizontal: spacing.md },
    switcher: {
      flexDirection: 'row',
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.md,
      padding: 3,
      marginTop: spacing.sm,
    },
    switchItem: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: radius.md - 3 },
    switchItemActive: { backgroundColor: theme.accentFill },
    switchText: { color: theme.textMuted, fontSize: 13, fontWeight: '700' },
    switchTextActive: { color: '#04121C' },

    board: { paddingHorizontal: spacing.md, paddingTop: spacing.md, gap: spacing.sm, alignItems: 'flex-start' },
    column: {
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.lg,
      padding: spacing.sm,
    },
    columnHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 4,
      paddingBottom: spacing.sm,
    },
    columnTitle: { color: theme.text, fontSize: 14, fontWeight: '800' },
    columnCount: { backgroundColor: theme.overlay, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 1 },
    columnCountText: { color: theme.textMuted, fontSize: 11, fontWeight: '700' },
    columnBody: { paddingBottom: spacing.sm },
    columnScroll: { flexGrow: 0 },
    columnEmpty: { color: theme.textMuted, fontSize: 12, textAlign: 'center', paddingVertical: spacing.lg },

    card: {
      backgroundColor: theme.card,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.md,
      padding: spacing.sm + 4,
      marginBottom: spacing.sm,
    },
    cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    priorityChip: { borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 },
    priorityText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.4 },
    moveButton: { padding: 2 },
    cardTitle: { color: theme.text, fontSize: 14, fontWeight: '700', marginTop: 8, lineHeight: 19 },
    cardTitleDone: { color: theme.textMuted, textDecorationLine: 'line-through' },
    working: { color: theme.accentGreen, fontSize: 11, fontWeight: '700', marginTop: 4 },
    cardBottom: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: spacing.sm,
    },
    cardMeta: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 },
    metaItem: { flexDirection: 'row', alignItems: 'center', gap: 3 },
    metaText: { color: theme.textMuted, fontSize: 11 },
  });

export default WorkBoard;
