import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Linking,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import DarkScreen from '../components/DarkScreen';
import GradientButton from '../components/GradientButton';
import Avatar from '../components/Avatar';
import { fetchTask, updateTask, deleteTask } from '../api/tasks.api';
import { afterTaskStatus, afterTaskDeleted } from '../utils/taskEffects';
import { fetchGroup } from '../api/groups.api';
import { useAuth } from '../context/AuthContext';
import { TIMER_PRESETS, listLayout, listMeta, listOf, minutesLabel, sectionLabel } from '../utils/taskLists';
import { readTimer, startTimer, stopTimer } from '../utils/taskTimer';
import { usd } from '../utils/format';
import { radius, spacing, useStyles, useTheme } from '../theme';
import AppAlert from '../components/AppAlert';

const priorityOf = (theme) => ({
  high: { label: 'HIGH PRIORITY', color: theme.danger },
  med: { label: 'MED PRIORITY', color: theme.warning },
  low: { label: 'LOW PRIORITY', color: theme.success },
});

const dueLabel = (value) => {
  if (!value) return 'No due date';
  const date = new Date(value);
  const today = new Date();
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  const stamp = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return sameDay ? `Today, ${stamp}` : stamp;
};

// A subtask as the server takes it: with its id when it has one, so the
// server keeps the same subtask rather than making a new one.
const subtaskPayload = (s) => ({ ...(s._id ? { _id: s._id } : {}), title: s.title, done: s.done });

// Full task view per the task-detail mockup: chips, due/assignee boxes, notes,
// checkable subtasks, links, and Mark as Done.
const TaskDetailScreen = ({ route, navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const { taskId } = route.params;
  const { user } = useAuth();
  const [task, setTask] = useState(null);
  const [newSubtask, setNewSubtask] = useState('');
  const [busy, setBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      (async () => {
        try {
          const data = await fetchTask(taskId);
          if (active) setTask(data);
        } catch (err) {
          AppAlert.alert('Could not load task', err.message);
          navigation.goBack();
        }
      })();
      return () => {
        active = false;
      };
    }, [taskId, navigation])
  );

  const patchTask = async (payload, revert) => {
    try {
      const updated = await updateTask(taskId, payload);
      setTask(updated);
    } catch (err) {
      if (revert) setTask(revert);
      AppAlert.alert('Could not update task', err.message);
    }
  };

  const toggleSubtask = (index) => {
    const before = task;
    const subtasks = task.subtasks.map((s, i) =>
      i === index ? { ...s, done: !s.done } : s
    );
    setTask({ ...task, subtasks });
    patchTask(
      { subtasks: subtasks.map(subtaskPayload) },
      before
    );
  };

  const addSubtask = () => {
    const title = newSubtask.trim();
    if (!title) return;
    setNewSubtask('');
    const subtasks = [...(task.subtasks ?? []), { title, done: false }];
    const before = task;
    setTask({ ...task, subtasks });
    patchTask(
      { subtasks: subtasks.map(subtaskPayload) },
      before
    );
  };

  // Starts the timer and opens its screen. One timer runs at a time on a
  // phone: starting this one ends another.
  const beginTimer = async (minutes) => {
    const running = await readTimer();
    const start = async () => {
      const groupId = task.group?._id ?? task.group;
      // The group's name is for the alarm's wording; the timer starts without it.
      const name = task.group?.name ?? (await fetchGroup(groupId).then((g) => g?.name).catch(() => null));
      await startTimer(task, minutes, { _id: groupId, name });
      navigation.navigate('Timer', { taskId });
    };
    if (running && running.taskId !== String(task._id)) {
      AppAlert.alert('Another timer is running', `Stop the timer on "${running.title}" and start this one?`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Start this one', onPress: start },
      ]);
    } else if (running) {
      navigation.navigate('Timer', { taskId });
    } else {
      start();
    }
  };

  const toggleDone = async () => {
    setBusy(true);
    try {
      let updated = await updateTask(taskId, {
        status: task.status === 'done' ? 'open' : 'done',
      });
      if (!updated.alert && task.alert) updated = { ...updated, alert: task.alert };
      setTask(updated);
      // Done means the timer on it has nothing left to time, and its reminder goes quiet.
      afterTaskStatus(updated, updated.status);
    } catch (err) {
      AppAlert.alert('Could not update task', err.message);
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = () => {
    AppAlert.alert('Delete task', `Delete "${task.title}"? This cannot be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteTask(taskId);
            afterTaskDeleted(task);
            navigation.goBack();
          } catch (err) {
            AppAlert.alert('Could not delete task', err.message);
          }
        },
      },
    ]);
  };

  if (!task) {
    return (
      <DarkScreen>
        <View style={styles.loading}>
          <ActivityIndicator color={theme.accentGreen} />
        </View>
      </DarkScreen>
    );
  }

  const priorities = priorityOf(theme);
  const priority = priorities[task.priority] ?? priorities.med;
  const isDone = task.status === 'done';
  const assignee = task.assignees?.[0];
  const doneCount = task.subtasks?.filter((s) => s.done).length ?? 0;
  const list = listOf(task);
  const layout = listLayout(list);
  const claimer = task.claimedBy;
  const worker = task.activeTimer?.userId;
  const workerIsMe = worker && String(worker._id ?? worker) === String(user?._id);
  const timerMinutes = task.alert?.kind === 'timer' ? task.alert.minutes : null;
  const details = [
    ['List', listMeta(list).label],
    task.quantity ? ['Quantity', task.quantity] : null,
    task.section && layout !== 'board' ? [layout === 'grocery' ? 'Aisle' : 'Section', sectionLabel(task.section)] : null,
    task.amount != null ? ['Amount', usd(task.amount)] : null,
    claimer ? ['Bringing it', String(claimer._id ?? claimer) === String(user?._id) ? 'You' : claimer.name ?? 'Someone'] : null,
    isDone && task.completedBy?.name
      ? ['Ticked by', String(task.completedBy._id) === String(user?._id) ? 'You' : task.completedBy.name]
      : null,
  ].filter(Boolean);

  return (
    <DarkScreen>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={navigation.goBack}
          activeOpacity={0.7}
        >
          <Ionicons name="chevron-back" size={18} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Task Details</Text>
        <TouchableOpacity
          style={styles.backButton}
          activeOpacity={0.7}
          onPress={confirmDelete}
        >
          <Ionicons name="ellipsis-horizontal" size={16} color={theme.text} />
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.title}>{task.title}</Text>

        <View style={styles.chipRow}>
          <View style={[styles.chip, { backgroundColor: `${priority.color}1F` }]}>
            <Text style={[styles.chipText, { color: priority.color }]}>{priority.label}</Text>
          </View>
          <View
            style={[
              styles.chip,
              { backgroundColor: isDone ? 'rgba(0,196,208,0.14)' : 'rgba(245,179,66,0.14)' },
            ]}
          >
            <Text style={[styles.chipText, { color: isDone ? theme.accentGreen : theme.warning }]}>
              {isDone ? 'DONE' : 'PENDING'}
            </Text>
          </View>
        </View>

        <View style={styles.boxRow}>
          <View style={styles.infoBox}>
            <Text style={styles.boxLabel}>DUE DATE</Text>
            <View style={styles.boxValueRow}>
              <Ionicons name="calendar-outline" size={13} color="#F5B342" />
              <Text style={styles.boxValue}>{dueLabel(task.dueAt)}</Text>
            </View>
          </View>
          <View style={styles.infoBox}>
            <Text style={styles.boxLabel}>ASSIGNEE</Text>
            <View style={styles.boxValueRow}>
              {assignee ? (
                <>
                  <Avatar name={assignee.name} size={18} solid />
                  <Text style={styles.boxValue} numberOfLines={1}>
                    {assignee.name}
                  </Text>
                </>
              ) : (
                <Text style={styles.boxValueMuted}>Unassigned</Text>
              )}
            </View>
          </View>
        </View>

        <View style={styles.detailCard}>
          {details.map(([label, value]) => (
            <View key={label} style={styles.detailRow}>
              <Text style={styles.detailLabel}>{label}</Text>
              <Text style={styles.detailValue} numberOfLines={1}>
                {value}
              </Text>
            </View>
          ))}
        </View>

        {worker ? (
          <TouchableOpacity
            style={styles.workingCard}
            activeOpacity={workerIsMe ? 0.8 : 1}
            onPress={workerIsMe ? () => navigation.navigate('Timer', { taskId }) : undefined}
          >
            <Ionicons name="timer-outline" size={16} color={theme.accentGreen} />
            <Text style={styles.workingText} numberOfLines={1}>
              {workerIsMe ? 'Your timer is running. Tap to open it' : `${worker.name ?? 'Someone'} is working on this`}
            </Text>
          </TouchableOpacity>
        ) : null}

        {!isDone && !workerIsMe ? (
          <>
            <Text style={styles.sectionLabel}>FOCUS TIMER</Text>
            <View style={styles.timerRow}>
              {(timerMinutes && !TIMER_PRESETS.includes(timerMinutes)
                ? [timerMinutes, ...TIMER_PRESETS]
                : TIMER_PRESETS
              ).map((minutes) => {
                const picked = minutes === timerMinutes;
                return (
                  <TouchableOpacity
                    key={minutes}
                    style={[styles.timerChip, picked && styles.timerChipOn]}
                    activeOpacity={0.8}
                    onPress={() => beginTimer(minutes)}
                    accessibilityLabel={`Start a ${minutes} minute timer`}
                  >
                    <Ionicons name="play" size={11} color={picked ? '#04121C' : theme.textMuted} />
                    <Text style={[styles.timerChipText, picked && styles.timerChipTextOn]}>{minutesLabel(minutes)}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </>
        ) : null}

        <Text style={styles.sectionLabel}>DESCRIPTION & NOTES</Text>
        <View style={styles.notesCard}>
          <Text style={task.notes ? styles.notesText : styles.notesEmpty}>
            {task.notes ||
              (task.source?.text
                ? `From chat: “${task.source.text}”`
                : 'No notes added for this task yet.')}
          </Text>
        </View>

        <View style={styles.sectionRow}>
          <Text style={styles.sectionLabel}>SUBTASKS</Text>
          {task.subtasks?.length ? (
            <Text style={styles.sectionMeta}>
              {doneCount} of {task.subtasks.length} completed
            </Text>
          ) : null}
        </View>

        {(task.subtasks ?? []).map((subtask, index) => (
          <TouchableOpacity
            key={subtask._id ?? index}
            style={styles.subtaskRow}
            activeOpacity={0.8}
            onPress={() => toggleSubtask(index)}
          >
            <View style={[styles.checkbox, subtask.done && styles.checkboxDone]}>
              {subtask.done && <Ionicons name="checkmark" size={12} color="#04241A" />}
            </View>
            <Text style={[styles.subtaskText, subtask.done && styles.subtaskTextDone]}>
              {subtask.title}
            </Text>
          </TouchableOpacity>
        ))}

        <View style={styles.addSubtaskRow}>
          <TextInput
            style={styles.addSubtaskInput}
            value={newSubtask}
            onChangeText={setNewSubtask}
            placeholder="Add a subtask…"
            placeholderTextColor={theme.textMuted}
            onSubmitEditing={addSubtask}
            returnKeyType="done"
          />
          <TouchableOpacity style={styles.addSubtaskButton} activeOpacity={0.8} onPress={addSubtask}>
            <Ionicons name="add" size={16} color={theme.accentGreen} />
          </TouchableOpacity>
        </View>

        {task.links?.length ? (
          <>
            <Text style={styles.sectionLabel}>ATTACHMENTS & LINKS</Text>
            {task.links.map((link, index) => (
              <TouchableOpacity
                key={link._id ?? index}
                style={styles.linkRow}
                activeOpacity={0.8}
                // Web links only: a link any group member can add must not be
                // able to open a payment app (upi://), dial (tel:) or deep-link
                // into another app.
                onPress={() => {
                  if (/^https?:\/\//i.test(link.url ?? '')) Linking.openURL(link.url).catch(() => {});
                }}
              >
                <View style={styles.linkIcon}>
                  <Ionicons name="link-outline" size={15} color={theme.accentBlue} />
                </View>
                <View style={styles.linkBody}>
                  <Text style={styles.linkTitle} numberOfLines={1}>
                    {link.title || link.url}
                  </Text>
                  <Text style={styles.linkUrl} numberOfLines={1}>
                    {link.url.replace(/^https?:\/\//, '')}
                  </Text>
                </View>
                <Ionicons name="open-outline" size={14} color={theme.textMuted} />
              </TouchableOpacity>
            ))}
          </>
        ) : null}
      </ScrollView>

      <View style={styles.footer}>
        <GradientButton
          title={isDone ? 'Reopen Task' : '✓ Mark as Done'}
          onPress={toggleDone}
          loading={busy}
        />
      </View>
    </DarkScreen>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  detailCard: {
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.lg,
  },
  detailRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 11 },
  detailLabel: { color: theme.textMuted, fontSize: 12, fontWeight: '600' },
  detailValue: { color: theme.text, fontSize: 13, fontWeight: '700', flexShrink: 1, marginLeft: spacing.md },
  workingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: `${theme.accentGreen}55`,
    backgroundColor: `${theme.accentGreen}14`,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  workingText: { color: theme.text, fontSize: 13, fontWeight: '700', flexShrink: 1 },
  timerRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.lg },
  timerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  timerChipOn: { backgroundColor: theme.accentFill, borderColor: theme.accentFill },
  timerChipText: { color: theme.textMuted, fontSize: 13, fontWeight: '700' },
  timerChipTextOn: { color: '#04121C' },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    color: theme.text,
    fontSize: 16,
    fontWeight: '800',
  },

  content: { paddingHorizontal: spacing.lg, paddingBottom: 120 },
  title: { color: theme.text, fontSize: 26, fontWeight: '800', lineHeight: 33, marginTop: spacing.sm },

  chipRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md, flexWrap: 'wrap' },
  chip: { borderRadius: 10, paddingHorizontal: spacing.sm + 2, paddingVertical: 4 },
  chipText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.6 },

  boxRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.lg },
  infoBox: {
    flex: 1,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  boxLabel: { color: theme.textMuted, fontSize: 9, fontWeight: '800', letterSpacing: 0.8 },
  boxValueRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: spacing.sm },
  boxValue: { color: theme.text, fontSize: 13, fontWeight: '700', flexShrink: 1 },
  boxValueMuted: { color: theme.textMuted, fontSize: 13 },

  sectionLabel: {
    color: theme.textMuted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
  },
  sectionMeta: { color: theme.accentGreen, fontSize: 11, fontWeight: '600', marginBottom: spacing.sm },

  notesCard: {
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  notesText: { color: theme.text, fontSize: 13, lineHeight: 20 },
  notesEmpty: { color: theme.textMuted, fontSize: 13, lineHeight: 20, fontStyle: 'italic' },

  subtaskRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 4,
    marginBottom: spacing.sm,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: theme.textMuted,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
  },
  checkboxDone: { backgroundColor: theme.accentFill, borderColor: theme.accentFill },
  subtaskText: { flex: 1, color: theme.text, fontSize: 13, fontWeight: '600' },
  subtaskTextDone: { color: theme.textMuted, textDecorationLine: 'line-through' },

  addSubtaskRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  addSubtaskInput: {
    flex: 1,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    color: theme.text,
    fontSize: 13,
  },
  addSubtaskButton: {
    width: 38,
    height: 38,
    borderRadius: radius.md,
    backgroundColor: 'rgba(0,196,208,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(0,196,208,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },

  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  linkIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: 'rgba(74,125,247,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
  },
  linkBody: { flex: 1, marginRight: spacing.sm },
  linkTitle: { color: theme.text, fontSize: 13, fontWeight: '600' },
  linkUrl: { color: theme.textMuted, fontSize: 11, marginTop: 1 },

  footer: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    bottom: spacing.lg,
  },
});

export default TaskDetailScreen;
