import React, { useMemo } from 'react';
import { View, Text, SectionList, StyleSheet } from 'react-native';
import MemberAvatars from '../../../components/MemberAvatars';
import { Initial, SectionLabel, TaskRow, firstNameOf, sameUser } from '../../../components/tasksUi';
import { PackingRow } from './PackingList';
import { minutesLabel } from '../../../utils/taskLists';
import { formatTime, isToday, usd } from '../../../utils/format';
import { Ionicons } from '@expo/vector-icons';
import { useStyles, useTheme } from '../../../theme';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "Today 2:30 PM", "Tomorrow 9:00 AM", "Fri 5:00 PM", then "10 Dec".
export const dueShort = (value) => {
  if (!value) return null;
  const due = new Date(value);
  if (isToday(value)) return `Today ${formatTime(due)}`;
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const days = Math.floor((due.getTime() - midnight.getTime()) / (24 * 60 * 60 * 1000));
  if (days === 1) return `Tomorrow ${formatTime(due)}`;
  if (days > 1 && days < 7) return `${DAYS[due.getDay()]} ${formatTime(due)}`;
  return `${due.getDate()} ${MONTHS[due.getMonth()]}`;
};

const names = (users, currentUserId) =>
  users
    .slice(0, 2)
    .map((user) => (sameUser(user, currentUserId) ? 'You' : firstNameOf(user)))
    .join(', ') + (users.length > 2 ? ` +${users.length - 2}` : '');

/**
 * The line under a task's title: who it is with, what it costs, when it is
 * due and whether it rings ("Rahul · due 10 Dec 🔔"); for a finished one,
 * who ticked it.
 */
export const taskSubtitle = (task, currentUserId) => {
  const parts = [];
  if (task.status === 'done') {
    const by = task.completedBy;
    if (by) parts.push(sameUser(by, currentUserId) ? 'You' : firstNameOf(by));
    if (task.amount != null) parts.push(usd(task.amount));
    return parts.join(' · ') || null;
  }
  if (task.assignees?.length) parts.push(names(task.assignees, currentUserId));
  if (task.amount != null) parts.push(usd(task.amount));
  if (task.alert?.kind === 'timer') parts.push(`${minutesLabel(task.alert.minutes ?? 25)} timer`);
  const due = dueShort(task.dueAt);
  if (due) {
    const late = new Date(task.dueAt).getTime() < Date.now();
    parts.push(`${late ? 'was due' : 'due'} ${due}`);
  }
  if (!parts.length && task.source?.text) return `From chat: “${task.source.text}”`;
  return parts.join(' · ') || null;
};

// A task that rings (a reminder) or counts down (a timer): a small line icon.
const AlertMark = ({ kind }) => {
  const theme = useTheme();
  return <Ionicons name={kind === 'timer' ? 'timer-outline' : 'alarm-outline'} size={18} color={theme.textMuted} />;
};

// What sits on the right of a task's row: who it is with, or that it rings.
export const taskRight = (task) => {
  if (task.assignees?.length === 1) return <Initial user={task.assignees[0]} size={28} />;
  if (task.assignees?.length > 1) return <MemberAvatars users={task.assignees} size={26} max={3} />;
  if (task.status !== 'done' && task.alert) {
    return <AlertMark kind={task.alert.kind} />;
  }
  return null;
};

// Today (and anything overdue), then what is coming up, then what is done:
// the layout the Tasks tab always had.
const groupByWhen = (tasks) => {
  const midnight = new Date();
  midnight.setHours(24, 0, 0, 0);
  const due = (task) => (task.dueAt ? new Date(task.dueAt).getTime() : Infinity);
  const open = tasks.filter((task) => task.status !== 'done').sort((a, b) => due(a) - due(b));
  const stamp = (task) => new Date(task.completedAt ?? task.updatedAt ?? 0).getTime();
  return [
    { key: 'today', title: 'Today', data: open.filter((task) => due(task) < midnight.getTime()) },
    { key: 'upcoming', title: 'Upcoming', data: open.filter((task) => due(task) >= midnight.getTime()) },
    {
      key: 'done',
      title: 'Completed',
      data: tasks.filter((task) => task.status === 'done').sort((a, b) => stamp(b) - stamp(a)),
    },
  ].filter((section) => section.data.length);
};

/**
 * A plain checklist, as "Before we go" is drawn: a tick box, the task, a
 * quieter line under it, and who it is with on the right, under Today,
 * Upcoming and Completed headings.
 *
 *   header   drawn above the rows (a board's view switcher)
 *   extra    { title, tasks, onClaim }: a second block under the list, for the
 *            shared things still to pack on a trip's "Before we go"
 */
const PlainList = ({ tasks, currentUserId, onToggle, onOpenTask, emptyText, header, extra }) => {
  const styles = useStyles(makeStyles);
  const extras = extra?.tasks ?? [];
  const sections = useMemo(() => groupByWhen(tasks), [tasks]);

  return (
    <SectionList
      sections={sections}
      keyExtractor={(item) => item._id}
      stickySectionHeadersEnabled={false}
      renderSectionHeader={({ section }) => <SectionLabel title={section.title} right={`${section.data.length}`} />}
      renderItem={({ item, index, section }) => (
        <TaskRow
          title={item.title}
          subtitle={taskSubtitle(item, currentUserId)}
          done={item.status === 'done'}
          last={index === section.data.length - 1}
          onToggle={() => onToggle?.(item)}
          onPress={() => onOpenTask?.(item)}
          right={taskRight(item)}
        />
      )}
      contentContainerStyle={styles.list}
      showsVerticalScrollIndicator={false}
      ListHeaderComponent={header ? <View style={styles.header}>{header}</View> : null}
      ListEmptyComponent={extras.length ? null : <Text style={styles.empty}>{emptyText}</Text>}
      ListFooterComponent={
        extras.length ? (
          <View>
            <SectionLabel title={extra.title} />
            {extras.map((item, index) => (
              <PackingRow
                key={item._id}
                item={item}
                currentUserId={currentUserId}
                onToggle={onToggle}
                onOpenTask={onOpenTask}
                onClaim={extra.onClaim}
                last={index === extras.length - 1}
              />
            ))}
          </View>
        ) : null
      }
    />
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    list: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 110 },
    header: { marginBottom: 6 },
    empty: {
      color: theme.textMuted,
      fontSize: 14,
      lineHeight: 21,
      textAlign: 'center',
      marginTop: 32,
      paddingHorizontal: 16,
    },
  });

export default PlainList;
