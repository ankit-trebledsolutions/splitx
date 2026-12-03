import React, { useMemo, useState } from 'react';
import { View, Text, ScrollView, SectionList, TouchableOpacity, StyleSheet, useWindowDimensions } from 'react-native';
import MemberAvatars from '../../../components/MemberAvatars';
import AppAlert from '../../../components/AppAlert';
import { Initial, SectionLabel, SegmentedTabs, TaskRow, firstNameOf, sameUser, tasksLook } from '../../../components/tasksUi';
import PlainList, { dueShort, taskRight, taskSubtitle } from './PlainList';
import { STAGES, minutesLabel } from '../../../utils/taskLists';
import { formatTime, isToday } from '../../../utils/format';
import { useStyles, useTheme } from '../../../theme';

// Room kept clear under the columns for the + Task button.
const BOARD_PADDING = 96;

const VIEWS = [
  { key: 'board', label: 'Board' },
  { key: 'list', label: 'List' },
  { key: 'mine', label: 'My tasks' },
  { key: 'calendar', label: 'Calendar' },
];

// The column a card sits in. A card from before boards existed has no stage:
// it goes by whether it is done.
export const stageOf = (task) => task.stage ?? (task.status === 'done' ? 'done' : 'todo');

const isMine = (task, userId) => (task.assignees ?? []).some((user) => sameUser(user, userId));

const dayKey = (value) => {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

const dayTitle = (value) => {
  if (isToday(value)) return 'Today';
  const date = new Date(value);
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (date.toDateString() === tomorrow.toDateString()) return 'Tomorrow';
  return date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
};

/**
 * A work group's tasks four ways: a board of columns, a plain list, only the
 * cards that are mine, or by the day they are due. A card changes column from
 * its "Move to" menu (press and hold it): moving it to Done marks it done.
 */
const WorkBoard = ({ tasks, currentUserId, onToggle, onOpenTask, onMove }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const look = tasksLook(theme);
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
  const days = useMemo(() => {
    const dated = tasks.filter((task) => task.dueAt).sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
    const byDay = new Map();
    for (const task of dated) {
      const key = dayKey(task.dueAt);
      if (!byDay.has(key)) byDay.set(key, { key, title: dayTitle(task.dueAt), data: [] });
      byDay.get(key).data.push(task);
    }
    const undated = tasks.filter((task) => !task.dueAt && task.status !== 'done');
    return [...byDay.values(), ...(undated.length ? [{ key: 'none', title: 'No date', data: undated }] : [])];
  }, [tasks]);

  const openMoveMenu = (task) => {
    const current = stageOf(task);
    AppAlert.alert('Move to', task.title, [
      ...STAGES.filter((stage) => stage.key !== current).map((stage) => ({
        text: stage.label,
        onPress: () => onMove?.(task, stage.key),
      })),
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const switcher = <SegmentedTabs items={VIEWS} value={view} onChange={setView} />;

  if (view === 'list' || view === 'mine') {
    return (
      <PlainList
        tasks={view === 'mine' ? mine : tasks}
        currentUserId={currentUserId}
        onToggle={onToggle}
        onOpenTask={onOpenTask}
        header={switcher}
        emptyText={view === 'mine' ? 'Nothing is assigned to you here.' : 'No cards yet. Tap + Task to add the first one.'}
      />
    );
  }

  if (view === 'calendar') {
    return (
      <SectionList
        sections={days}
        keyExtractor={(item) => item._id}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={styles.calendar}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={switcher}
        renderSectionHeader={({ section }) => <SectionLabel title={section.title} right={String(section.data.length)} />}
        renderItem={({ item, index, section }) => (
          <TaskRow
            title={item.title}
            subtitle={
              section.key === 'none'
                ? taskSubtitle(item, currentUserId)
                : [formatTime(item.dueAt), item.alert?.kind === 'reminder' ? '\u{1F514}' : null].filter(Boolean).join(' ')
            }
            done={item.status === 'done'}
            last={index === section.data.length - 1}
            onToggle={() => onToggle?.(item)}
            onPress={() => onOpenTask?.(item)}
            right={taskRight(item)}
          />
        )}
        ListEmptyComponent={<Text style={styles.columnEmpty}>No cards yet. Tap + Task to add the first one.</Text>}
      />
    );
  }

  const columnWidth = Math.min(Math.round(width * 0.56), 320);

  const renderCard = (task) => {
    const subtasks = task.subtasks ?? [];
    const subtasksDone = subtasks.filter((subtask) => subtask.done).length;
    const done = stageOf(task) === 'done';
    const chip =
      task.priority === 'high'
        ? { label: 'High', color: look.red, tint: look.redTint }
        : task.priority === 'med'
          ? { label: 'Medium', color: look.amber, tint: look.amberTint }
          : null;
    const timerMinutes = task.activeTimer?.minutes ?? (task.alert?.kind === 'timer' ? task.alert.minutes : null);
    const worker = task.activeTimer?.userId;
    const due = dueShort(task.dueAt);
    const people = task.assignees ?? [];
    return (
      <TouchableOpacity
        key={task._id}
        style={styles.card}
        activeOpacity={0.85}
        onPress={() => onOpenTask?.(task)}
        onLongPress={() => openMoveMenu(task)}
        delayLongPress={350}
        accessibilityHint="Press and hold to move it to another column"
      >
        {chip && !done ? (
          <View style={[styles.priority, { backgroundColor: chip.tint }]}>
            <Text style={[styles.priorityText, { color: chip.color }]}>{chip.label}</Text>
          </View>
        ) : null}
        <Text style={[styles.cardTitle, done && styles.cardTitleDone]} numberOfLines={3}>
          {task.title}
        </Text>

        {timerMinutes ? (
          <Text style={styles.meta} numberOfLines={1}>
            {'⏱️'}  {minutesLabel(timerMinutes)} timer
          </Text>
        ) : null}
        {worker ? (
          <Text style={styles.working} numberOfLines={1}>
            {sameUser(worker, currentUserId) ? 'You are working on this' : `${firstNameOf(worker)} is working on this`}
          </Text>
        ) : null}

        {subtasks.length ? (
          <>
            <View style={styles.track}>
              <View style={[styles.trackFill, { width: `${Math.round((subtasksDone / subtasks.length) * 100)}%` }]} />
            </View>
            <Text style={styles.subtasks}>
              {subtasksDone} of {subtasks.length} subtasks
            </Text>
          </>
        ) : null}

        {due || people.length ? (
          <View style={styles.cardBottom}>
            <Text style={[styles.meta, styles.metaGrow]} numberOfLines={1}>
              {due ? `${task.alert?.kind === 'reminder' ? '⏰' : '\u{1F514}'}  ${due}` : ''}
            </Text>
            {people.length === 1 ? <Initial user={people[0]} size={26} /> : null}
            {people.length > 1 ? <MemberAvatars users={people} size={24} max={3} /> : null}
          </View>
        ) : null}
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
        snapToInterval={columnWidth + 14}
        decelerationRate="fast"
      >
        {columns.map((column) => (
          <View
            key={column.key}
            style={[{ width: columnWidth }, boardHeight ? { maxHeight: boardHeight - BOARD_PADDING } : null]}
          >
            <View style={styles.columnHeader}>
              <Text style={styles.columnTitle}>{column.label}</Text>
              <Text style={styles.columnCount}>{column.cards.length}</Text>
            </View>
            <ScrollView style={styles.columnScroll} showsVerticalScrollIndicator={false} nestedScrollEnabled>
              {column.cards.length ? (
                column.cards.map(renderCard)
              ) : (
                <Text style={styles.columnEmpty}>
                  {column.key === 'todo' ? 'Tap + Task to add a card' : 'Nothing here yet'}
                </Text>
              )}
            </ScrollView>
          </View>
        ))}
      </ScrollView>
    </View>
  );
};

const makeStyles = (theme) => {
  const look = tasksLook(theme);
  return StyleSheet.create({
    fill: { flex: 1 },
    switcherPad: { paddingHorizontal: 20, paddingTop: 4 },
    calendar: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 110 },

    board: { paddingHorizontal: 20, paddingTop: 18, gap: 14, alignItems: 'flex-start' },
    columnHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingBottom: 12,
    },
    columnTitle: { color: theme.text, fontSize: 16, fontWeight: '800' },
    columnCount: { color: theme.textMuted, fontSize: 16, fontWeight: '800' },
    columnScroll: { flexGrow: 0 },
    columnEmpty: { color: theme.textMuted, fontSize: 13, textAlign: 'center', paddingVertical: 24 },

    card: {
      backgroundColor: look.card,
      borderWidth: 1,
      borderColor: look.cardBorder,
      borderRadius: 20,
      padding: 14,
      marginBottom: 12,
    },
    priority: { alignSelf: 'flex-start', borderRadius: 8, paddingHorizontal: 9, paddingVertical: 4, marginBottom: 8 },
    priorityText: { fontSize: 13, fontWeight: '800' },
    cardTitle: { color: theme.text, fontSize: 17, fontWeight: '800', lineHeight: 22 },
    cardTitleDone: { color: theme.textMuted, textDecorationLine: 'line-through' },
    meta: { color: theme.textMuted, fontSize: 14, marginTop: 10 },
    metaGrow: { flex: 1 },
    working: { color: look.green, fontSize: 12, fontWeight: '700', marginTop: 6 },
    track: { height: 5, borderRadius: 3, backgroundColor: look.pill, marginTop: 12, overflow: 'hidden' },
    trackFill: { height: 5, borderRadius: 3, backgroundColor: look.greenFill },
    subtasks: { color: theme.textMuted, fontSize: 13, marginTop: 8 },
    cardBottom: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 8 },
  });
};

export default WorkBoard;
