import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Modal,
  Pressable,
  ScrollView,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import TextField from './TextField';
import GradientButton from './GradientButton';
import Avatar from './Avatar';
import CalendarPanel from './CalendarPanel';
import TimerLengths from './TimerLengths';
import { firstNameOf, tasksLook } from './tasksUi';
import useSheetBottom from '../hooks/useSheetBottom';
import useSheetFrame from '../hooks/useSheetFrame';
import { spacing, useStyles, useTheme } from '../theme';
import { formatTime, isToday } from '../utils/format';
import {
  DEFAULT_LIST,
  GROCERY_SECTIONS,
  PACKING_SECTIONS,
  listLayout,
  listMeta,
  listOf,
  minutesLabel,
} from '../utils/taskLists';

// "Make sure it gets done": nothing, a reminder that rings at the due time,
// or a timer started later from the task.
const ENSURE = [
  { value: 'none', label: 'Nothing', hint: 'Just a task', emoji: null },
  { value: 'reminder', label: 'Reminder', hint: 'Rings like an alarm', emoji: '⏰' },
  { value: 'timer', label: 'Timer', hint: 'Focus countdown', emoji: '⏱️' },
];

const PRIORITIES = [
  { value: 'high', label: 'High', emoji: '\u{1F525}' },
  { value: 'med', label: 'Medium', emoji: '\u{1F538}' },
  { value: 'low', label: 'Low', emoji: '\u{1F539}' },
];

// What each kind of list asks for. Groceries and packing are quick items with
// no date unless one is set; a bill has an amount instead of a priority.
const fieldsFor = (list) => {
  const layout = listLayout(list);
  if (layout === 'grocery') return { quantity: true, sections: GROCERY_SECTIONS, dueByDefault: false };
  if (layout === 'packing') return { quantity: true, sections: PACKING_SECTIONS, dueByDefault: false };
  if (list === 'bill') return { amount: true, assignees: true, dueByDefault: true, everyone: true };
  if (layout === 'board') return { priority: true, assignees: true, subtasks: true, dueByDefault: true };
  return { priority: true, assignees: true, dueByDefault: true };
};

// Rounds to the next half hour so the default due time is never in the past.
const defaultDueAt = () => {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setMinutes(date.getMinutes() > 30 ? 60 : 30, 0, 0);
  return date;
};

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "Fri, 5 Dec"
const dateLabel = (date) => `${DAYS[date.getDay()]}, ${date.getDate()} ${MONTHS[date.getMonth()]}`;

// The date chip: "Today", "Fri" within the week, then "5 Dec".
const dayChip = (date) => {
  if (isToday(date)) return 'Today';
  const days = Math.round((date.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
  return days >= 0 && days < 7 ? DAYS[date.getDay()] : `${date.getDate()} ${MONTHS[date.getMonth()]}`;
};

/**
 * Bottom sheet for creating a task, either from scratch or pre-filled from a
 * chat message the suggest banner picked up. Drawn as "Adding a task" in the
 * Tasks concept: the title, a row of chips (who, when, how urgent, repeat),
 * three cards under "Make sure it gets done", and who hears it.
 *   suggestion: { title, from: { name }, text, at } | null
 *   lists      the group's lists (keys); more than one adds a list chip
 *   list       the list the sheet opens on
 *
 * Editing: pass `task` (the saved task) and the sheet opens filled in, as
 * "Edit task". It then changes only the task's own fields (the reminder and
 * the timer are set from the task's screen), onSubmit gets the changed
 * fields alone, and `onDelete` adds "Delete task" under the form.
 *
 * onSubmit(task, ensure): `task` is the createTask payload. `ensure` is what
 * was picked under "Make sure it gets done":
 *   { kind: 'none' } | { kind: 'timer', minutes }
 *   | { kind: 'reminder', audience, earlyMinutes, repeatWeekly }   (rings at task.dueAt)
 */
const NewTaskSheet = ({ visible, members = [], suggestion, lists = [DEFAULT_LIST], list: openOn, task: editing = null, onClose, onSubmit, onDelete }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState('high');
  const [assignees, setAssignees] = useState([]);
  const [dueAt, setDueAt] = useState(defaultDueAt);
  const [list, setList] = useState(openOn ?? lists[0] ?? DEFAULT_LIST);
  const [hasDue, setHasDue] = useState(true);
  const [quantity, setQuantity] = useState('');
  const [section, setSection] = useState('');
  const [amount, setAmount] = useState('');
  const [subtasks, setSubtasks] = useState([]);
  const [newSubtask, setNewSubtask] = useState('');
  const [ensure, setEnsure] = useState('reminder');
  const [early, setEarly] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const [audience, setAudience] = useState('me');
  const [minutes, setMinutes] = useState(25);
  // Which chip's choices are open under the row: 'list' | 'assign' | 'date' | null
  const [panel, setPanel] = useState(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const sheetBottom = useSheetBottom(spacing.md);
  // Keeps the sheet between the status bar and the keyboard, so the form
  // scrolls and the button stays in reach.
  const frame = useSheetFrame();
  const fields = fieldsFor(list);

  // Re-seed each time the sheet opens so a new suggestion replaces the old draft.
  useEffect(() => {
    if (!visible) return;
    if (editing) {
      setTitle(editing.title ?? '');
      setPriority(editing.priority ?? 'med');
      setAssignees((editing.assignees ?? []).map((person) => String(person?._id ?? person)));
      setDueAt(editing.dueAt ? new Date(editing.dueAt) : defaultDueAt());
      setHasDue(Boolean(editing.dueAt));
      setList(listOf(editing));
      setQuantity(editing.quantity ?? '');
      setSection(editing.section ?? '');
      setAmount(editing.amount != null ? String(editing.amount) : '');
      setSubtasks([]);
      setNewSubtask('');
      setEnsure('none');
      setRepeat(false);
      setPanel(null);
      setCalendarOpen(false);
      setError('');
      setSaving(false);
      return;
    }
    setTitle(suggestion?.title ?? '');
    setPriority('high');
    setAssignees([]);
    setDueAt(defaultDueAt());
    setPanel(null);
    setCalendarOpen(false);
    setError('');
    setSaving(false);
    const first = lists.includes(openOn) ? openOn : lists[0] ?? DEFAULT_LIST;
    setList(first);
    setQuantity('');
    setAmount('');
    setSubtasks([]);
    setNewSubtask('');
    setEarly(false);
    setRepeat(false);
    setMinutes(25);
  }, [visible, suggestion, editing]);

  // The list decides which fields there are, and whether a date starts on. A
  // reminder is the default whenever there is a due time to ring at.
  useEffect(() => {
    // A saved task keeps what it has.
    if (!visible || editing) return;
    const next = fieldsFor(list);
    setHasDue(next.dueByDefault);
    setEnsure(next.dueByDefault ? 'reminder' : 'none');
    // A bill "rings everyone on the due date" unless told otherwise.
    setAudience(next.everyone ? 'everyone' : 'me');
    setSection(next.sections ? next.sections[next.sections.length - 1].key : '');
    setCalendarOpen(false);
  }, [visible, list, editing]);

  const togglePanel = (name) => {
    setPanel((open) => (open === name ? null : name));
    setCalendarOpen(false);
  };

  const pickEnsure = (value) => {
    setEnsure(value);
    // A reminder rings at the due time, so it needs one.
    if (value === 'reminder') setHasDue(true);
    else setRepeat(false);
  };

  const clearDue = () => {
    setHasDue(false);
    if (ensure === 'reminder') setEnsure('none');
    setRepeat(false);
    setPanel(null);
    setCalendarOpen(false);
  };

  const toggleRepeat = () => {
    setRepeat((on) => {
      // Repeating is the reminder's doing: it rings again each week.
      if (!on) {
        setEnsure('reminder');
        setHasDue(true);
      }
      return !on;
    });
  };

  const cyclePriority = () => {
    const index = PRIORITIES.findIndex((option) => option.value === priority);
    setPriority(PRIORITIES[(index + 1) % PRIORITIES.length].value);
  };

  const addSubtask = () => {
    const text = newSubtask.trim();
    if (!text || subtasks.length >= 20) return;
    setSubtasks((prev) => [...prev, text]);
    setNewSubtask('');
  };

  const toggleAssignee = (memberId) => {
    setAssignees((prev) => {
      const next = prev.includes(memberId) ? prev.filter((id) => id !== memberId) : [...prev, memberId];
      // Someone was given the task: the reminder is theirs to hear, as drawn.
      if (next.length && !prev.length && audience === 'me') setAudience('assignees');
      if (!next.length && audience === 'assignees') setAudience('me');
      return next;
    });
  };

  const shiftDate = (days) => {
    setDueAt((prev) => {
      const next = new Date(prev);
      next.setDate(next.getDate() + days);
      return next;
    });
  };

  const shiftTime = (by) => {
    setDueAt((prev) => {
      const next = new Date(prev);
      next.setMinutes(next.getMinutes() + by);
      return next;
    });
  };

  const submit = async () => {
    if (title.trim().length < 2) {
      setError('Give the task a title');
      return;
    }
    const rupees = Number(String(amount).replace(/,/g, ''));
    if (fields.amount && amount.trim() && !(rupees >= 0)) {
      setError('The amount should be a number');
      return;
    }
    if (editing) {
      setSaving(true);
      try {
        await onSubmit({
          title: title.trim(),
          ...(fields.priority ? { priority } : {}),
          ...(fields.assignees ? { assignees } : {}),
          dueAt: hasDue ? dueAt.toISOString() : null,
          ...(fields.quantity ? { quantity: quantity.trim() } : {}),
          ...(fields.sections && section ? { section } : {}),
          ...(fields.amount && amount.trim() ? { amount: rupees } : {}),
        });
      } finally {
        setSaving(false);
      }
      return;
    }
    if (ensure === 'reminder' && dueAt.getTime() <= Date.now()) {
      setError('Pick a time in the future for the reminder');
      return;
    }
    const pending = newSubtask.trim();
    const allSubtasks = pending ? [...subtasks, pending] : subtasks;
    setSaving(true);
    try {
      await onSubmit(
        {
          title: title.trim(),
          list,
          priority: fields.priority ? priority : 'med',
          assignees: fields.assignees ? assignees : [],
          dueAt: hasDue ? dueAt.toISOString() : null,
          ...(fields.quantity && quantity.trim() ? { quantity: quantity.trim() } : {}),
          ...(fields.sections ? { section } : {}),
          ...(fields.amount && amount.trim() ? { amount: rupees } : {}),
          ...(fields.subtasks && allSubtasks.length
            ? { subtasks: allSubtasks.map((text) => ({ title: text, done: false })) }
            : {}),
          source: suggestion?.source,
        },
        ensure === 'reminder'
          ? {
              kind: 'reminder',
              // "The assignees" with nobody picked would ring for no one but me anyway.
              audience: audience === 'assignees' && !assignees.length ? 'me' : audience,
              earlyMinutes: early ? 60 : null,
              repeatWeekly: repeat,
            }
          : ensure === 'timer'
            ? { kind: 'timer', minutes }
            : { kind: 'none' }
      );
    } finally {
      setSaving(false);
    }
  };

  const picked = members.filter((member) => assignees.includes(member._id));
  const assigneeLabel = picked.length
    ? `${firstNameOf(picked[0])}${picked.length > 1 ? ` +${picked.length - 1}` : ''}`
    : 'Assign';
  const priorityNow = PRIORITIES.find((option) => option.value === priority) ?? PRIORITIES[0];
  const audiences = [
    { value: 'me', label: 'Only me' },
    ...(fields.assignees && picked.length
      ? [{ value: 'assignees', label: picked.length === 1 ? `${firstNameOf(picked[0])} (assigned)` : 'Assigned people' }]
      : []),
    { value: 'everyone', label: 'Everyone' },
  ];

  const chip = (key, emoji, label, { on = false, onPress }) => (
    <TouchableOpacity
      key={key}
      style={[styles.chip, on && styles.chipOn]}
      activeOpacity={0.8}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {emoji ? <Text style={styles.chipEmoji}>{emoji}</Text> : null}
      <Text style={[styles.chipText, on && styles.chipTextOn]} numberOfLines={1}>
        {label}
      </Text>
    </TouchableOpacity>
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop} {...frame.backdropProps}>
        {/* Behind the sheet, so a tap outside closes it. Not around the sheet: on
            Android a pressable ancestor takes slow drags away from the native
            scroll views inside, leaving only flicks (see FormSheet). */}
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={frame.wrapStyle}>
          <View style={[styles.sheet, { paddingBottom: frame.keyboardOpen ? spacing.md : sheetBottom }]}>
            <View style={styles.grabber} />
            <Text style={styles.title}>
              {editing ? (fields.quantity ? 'Edit item' : 'Edit task') : fields.quantity ? 'New item' : 'New task'}
            </Text>

            <ScrollView style={styles.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} nestedScrollEnabled>
              {suggestion?.from && (
                <View style={styles.quote}>
                  <Avatar name={suggestion.from.name} size={28} solid />
                  <View style={styles.quoteBody}>
                    <Text style={styles.quoteMeta}>
                      Mentioned by {suggestion.from.name}
                      {suggestion.at ? ` · ${formatTime(suggestion.at)}` : ''}
                    </Text>
                    <Text style={styles.quoteText} numberOfLines={2}>
                      {'“'}
                      {suggestion.text}
                      {'”'}
                    </Text>
                  </View>
                </View>
              )}

              <TextInput
                style={styles.titleInput}
                value={title}
                onChangeText={(text) => {
                  setTitle(text);
                  if (error) setError('');
                }}
                placeholder={fields.quantity ? 'What is needed?' : 'What needs doing?'}
                placeholderTextColor={theme.textMuted}
                maxLength={200}
                returnKeyType="done"
              />
              {error ? <Text style={styles.error}>{error}</Text> : null}

              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll} keyboardShouldPersistTaps="handled">
                <View style={styles.chipRow}>
                  {lists.length > 1 && !editing
                    ? chip('list', listMeta(list).emoji, listMeta(list).label, { onPress: () => togglePanel('list') })
                    : null}
                  {fields.assignees
                    ? chip('assign', '\u{1F464}', assigneeLabel, { on: picked.length > 0, onPress: () => togglePanel('assign') })
                    : null}
                  {chip('date', '\u{1F4C5}', hasDue ? dayChip(dueAt) : 'No date', {
                    onPress: () => {
                      setHasDue(true);
                      togglePanel('date');
                    },
                  })}
                  {fields.priority ? chip('priority', priorityNow.emoji, priorityNow.label, { onPress: cyclePriority }) : null}
                  {editing ? null : chip('repeat', '\u{1F501}', repeat ? 'Every week' : 'Repeat', { on: repeat, onPress: toggleRepeat })}
                </View>
              </ScrollView>

              {panel === 'list' ? (
                <View style={styles.panel}>
                  <View style={styles.wrap}>
                    {lists.map((key) =>
                      chip(key, listMeta(key).emoji, listMeta(key).label, {
                        on: key === list,
                        onPress: () => {
                          setList(key);
                          setPanel(null);
                        },
                      })
                    )}
                  </View>
                </View>
              ) : null}

              {panel === 'assign' ? (
                <View style={styles.panel}>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                    <View style={styles.people}>
                      {members.map((member) => {
                        const active = assignees.includes(member._id);
                        return (
                          <TouchableOpacity
                            key={member._id}
                            activeOpacity={0.8}
                            onPress={() => toggleAssignee(member._id)}
                            style={styles.person}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: active }}
                            accessibilityLabel={member.name}
                          >
                            <Avatar name={member.name} size={42} solid style={active ? styles.personOn : styles.personOff} />
                            <Text style={[styles.personName, active && styles.personNameOn]} numberOfLines={1}>
                              {firstNameOf(member)}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </ScrollView>
                </View>
              ) : null}

              {panel === 'date' && hasDue ? (
                <View style={styles.panel}>
                  <View style={styles.dueRow}>
                    <View style={styles.stepper}>
                      <TouchableOpacity onPress={() => shiftDate(-1)} style={styles.stepButton} accessibilityLabel="A day earlier">
                        <Ionicons name="chevron-back" size={16} color={theme.textMuted} />
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.stepValue} onPress={() => setCalendarOpen((open) => !open)} activeOpacity={0.7}>
                        <Text style={styles.stepText}>{dateLabel(dueAt)}</Text>
                        <Ionicons name={calendarOpen ? 'chevron-up' : 'chevron-down'} size={12} color={theme.textMuted} />
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => shiftDate(1)} style={styles.stepButton} accessibilityLabel="A day later">
                        <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                      </TouchableOpacity>
                    </View>
                    <View style={styles.stepper}>
                      <TouchableOpacity onPress={() => shiftTime(-30)} style={styles.stepButton} accessibilityLabel="Half an hour earlier">
                        <Ionicons name="chevron-back" size={16} color={theme.textMuted} />
                      </TouchableOpacity>
                      <View style={styles.stepValue}>
                        <Text style={styles.stepText}>{formatTime(dueAt)}</Text>
                      </View>
                      <TouchableOpacity onPress={() => shiftTime(30)} style={styles.stepButton} accessibilityLabel="Half an hour later">
                        <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                      </TouchableOpacity>
                    </View>
                  </View>
                  {calendarOpen ? (
                    <CalendarPanel value={dueAt} onChange={setDueAt} onDone={() => setCalendarOpen(false)} />
                  ) : null}
                  <TouchableOpacity onPress={clearDue} style={styles.noDate} accessibilityRole="button">
                    <Text style={styles.noDateText}>No date</Text>
                  </TouchableOpacity>
                </View>
              ) : null}

              {fields.quantity ? (
                <View style={styles.field}>
                  <TextField label="Quantity" value={quantity} onChangeText={setQuantity} placeholder="e.g. 2 kg, 1 dozen" />
                </View>
              ) : null}

              {fields.sections ? (
                <>
                  <Text style={styles.label}>{listLayout(list) === 'grocery' ? 'Aisle' : 'Who packs it'}</Text>
                  <View style={styles.wrap}>
                    {fields.sections.map((option) =>
                      chip(option.key, null, option.label, { on: section === option.key, onPress: () => setSection(option.key) })
                    )}
                  </View>
                </>
              ) : null}

              {fields.amount ? (
                <View style={styles.field}>
                <TextField
                  label={'Amount (₹)'}
                  value={amount}
                  onChangeText={setAmount}
                  placeholder="e.g. 18000"
                  keyboardType="numeric"
                />
                </View>
              ) : null}

              {fields.subtasks && !editing ? (
                <>
                  <Text style={styles.label}>Subtasks</Text>
                  {subtasks.map((text, index) => (
                    <View key={`${text}-${index}`} style={styles.subtaskRow}>
                      <Ionicons name="ellipse-outline" size={14} color={theme.textMuted} />
                      <Text style={styles.subtaskText} numberOfLines={1}>
                        {text}
                      </Text>
                      <TouchableOpacity
                        hitSlop={8}
                        onPress={() => setSubtasks((prev) => prev.filter((_, i) => i !== index))}
                        accessibilityLabel={`Remove ${text}`}
                      >
                        <Ionicons name="close" size={16} color={theme.textMuted} />
                      </TouchableOpacity>
                    </View>
                  ))}
                  <View style={styles.subtaskAdd}>
                    <TextInput
                      style={styles.subtaskInput}
                      value={newSubtask}
                      onChangeText={setNewSubtask}
                      placeholder="Add a step"
                      placeholderTextColor={theme.textMuted}
                      onSubmitEditing={addSubtask}
                      returnKeyType="done"
                      maxLength={200}
                    />
                    <TouchableOpacity onPress={addSubtask} hitSlop={8} accessibilityLabel="Add the step">
                      <Ionicons name="add-circle" size={24} color={tasksLook(theme).green} />
                    </TouchableOpacity>
                  </View>
                </>
              ) : null}

              {editing ? null : (
              <>
              <Text style={styles.label}>Make sure it gets done</Text>
              <View style={styles.ensureRow}>
                {ENSURE.map((option) => {
                  const active = ensure === option.value;
                  return (
                    <TouchableOpacity
                      key={option.value}
                      style={[styles.ensure, active && styles.ensureOn]}
                      activeOpacity={0.8}
                      onPress={() => pickEnsure(option.value)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active }}
                      accessibilityLabel={`${option.label}: ${option.hint}`}
                    >
                      {option.emoji ? <Text style={styles.ensureEmoji}>{option.emoji}</Text> : <View style={styles.ensureDash} />}
                      <Text style={styles.ensureLabel}>{option.label}</Text>
                      <Text style={styles.ensureHint}>{option.hint}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {hasDue ? (
                <TouchableOpacity style={styles.line} activeOpacity={0.8} onPress={() => togglePanel('date')}>
                  <Text style={styles.lineLabel}>When</Text>
                  <Text style={styles.lineValue}>
                    {dateLabel(dueAt)} {'·'} {formatTime(dueAt)}
                  </Text>
                </TouchableOpacity>
              ) : null}

              {ensure === 'reminder' ? (
                <>
                  <TouchableOpacity
                    style={styles.line}
                    activeOpacity={0.8}
                    onPress={() => setEarly((on) => !on)}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: early }}
                    accessibilityLabel="Also ring 1 hour before"
                  >
                    <Text style={styles.lineLabel}>Also ring</Text>
                    <Text style={[styles.lineValue, !early && styles.lineValueOff]}>{early ? '1 hour before' : 'Off'}</Text>
                  </TouchableOpacity>

                  <Text style={styles.label}>Who hears it</Text>
                  <View style={styles.wrap}>
                    {audiences.map((option) =>
                      chip(option.value, null, option.label, {
                        on: audience === option.value,
                        onPress: () => setAudience(option.value),
                      })
                    )}
                  </View>
                </>
              ) : null}

              {ensure === 'timer' ? (
                <>
                  <View style={styles.line}>
                    <Text style={styles.lineLabel}>Timer</Text>
                    <Text style={styles.lineValue}>{minutesLabel(minutes)}</Text>
                  </View>
                  <TimerLengths value={minutes} onChange={setMinutes} live style={styles.lengths} />
                  <Text style={styles.note}>Start it from the task when you sit down to do it.</Text>
                </>
              ) : null}
              </>
              )}

              {editing && onDelete ? (
                <TouchableOpacity style={styles.delete} onPress={onDelete} activeOpacity={0.8} accessibilityRole="button">
                  <Ionicons name="trash-outline" size={15} color={theme.coral} />
                  <Text style={styles.deleteText}>{fields.quantity ? 'Delete item' : 'Delete task'}</Text>
                </TouchableOpacity>
              ) : null}
            </ScrollView>

            <GradientButton
              pill
              title={editing ? 'Save changes' : fields.quantity ? 'Add item' : 'Add task'}
              onPress={submit}
              loading={saving}
              style={styles.save}
            />
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
};

const makeStyles = (theme) => {
  const look = tasksLook(theme);
  const field = theme.isDark ? '#181C22' : '#F1F4F8';
  return StyleSheet.create({
    delete: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 14,
      marginTop: 18,
    },
    deleteText: { color: theme.coral, fontSize: 14, fontWeight: '700' },
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'flex-end' },
    sheet: {
      // Lets the sheet stop at the wrapper's height, so a long form scrolls
      // inside it. Without this it grows past the bottom of the screen and
      // the last rows and the button cannot be reached.
      flexShrink: 1,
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
      marginTop: 10,
      marginBottom: 16,
    },
    title: { color: theme.text, fontSize: 24, fontWeight: '800' },
    body: { marginTop: 14 },

    quote: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: field,
      borderRadius: 16,
      padding: 12,
      marginBottom: 12,
    },
    quoteBody: { flex: 1, marginLeft: spacing.sm },
    quoteMeta: { color: theme.textMuted, fontSize: 11 },
    quoteText: { color: theme.text, fontSize: 12, fontStyle: 'italic', marginTop: 2 },

    titleInput: {
      height: 56,
      borderRadius: 18,
      backgroundColor: field,
      color: theme.text,
      fontSize: 17,
      fontWeight: '700',
      paddingHorizontal: 18,
    },
    error: { color: theme.danger, fontSize: 12, marginTop: 6 },

    chipScroll: { marginTop: 12, marginHorizontal: -20 },
    chipRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 20 },
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      height: 44,
      borderRadius: 22,
      borderWidth: 1.5,
      borderColor: look.cardBorder,
      backgroundColor: field,
      paddingHorizontal: 16,
    },
    chipOn: { borderColor: look.greenBorder, backgroundColor: look.greenTint },
    chipEmoji: { fontSize: 14 },
    chipText: { color: theme.text, fontSize: 15, fontWeight: '700' },
    chipTextOn: { color: look.green },

    panel: { backgroundColor: field, borderRadius: 18, padding: 12, marginTop: 10 },
    people: { flexDirection: 'row', gap: 14 },
    person: { alignItems: 'center', width: 56 },
    personOff: { opacity: 0.4 },
    personOn: { opacity: 1, borderWidth: 2, borderColor: look.greenBorder },
    personName: { color: theme.textMuted, fontSize: 11, fontWeight: '600', marginTop: 4 },
    personNameOn: { color: look.green },

    dueRow: { flexDirection: 'row', gap: 8 },
    stepper: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: theme.isDark ? '#0F1217' : '#FFFFFF',
      borderRadius: 12,
      paddingHorizontal: 2,
      paddingVertical: 10,
    },
    stepButton: { paddingHorizontal: 6, paddingVertical: 2 },
    stepValue: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    stepText: { color: theme.text, fontSize: 13, fontWeight: '700' },
    noDate: { alignSelf: 'center', paddingTop: 10, paddingBottom: 2 },
    noDateText: { color: theme.textMuted, fontSize: 13, fontWeight: '700' },

    label: {
      color: theme.textMuted,
      fontSize: 12,
      fontWeight: '800',
      letterSpacing: 1.6,
      textTransform: 'uppercase',
      marginTop: 20,
      marginBottom: 10,
    },

    ensureRow: { flexDirection: 'row', gap: 10 },
    ensure: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 104,
      borderRadius: 20,
      borderWidth: 1.5,
      borderColor: look.cardBorder,
      backgroundColor: field,
      paddingHorizontal: 6,
      paddingVertical: 12,
    },
    ensureOn: { borderColor: look.greenBorder, backgroundColor: look.greenTint },
    ensureEmoji: { fontSize: 22, marginBottom: 6 },
    ensureDash: { width: 22, height: 3, borderRadius: 2, backgroundColor: theme.text, marginTop: 10, marginBottom: 16 },
    ensureLabel: { color: theme.text, fontSize: 15, fontWeight: '800' },
    ensureHint: { color: theme.textMuted, fontSize: 12, textAlign: 'center', marginTop: 2 },

    line: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      height: 54,
      borderRadius: 18,
      backgroundColor: field,
      paddingHorizontal: 18,
      marginTop: 10,
    },
    lineLabel: { color: theme.text, fontSize: 16 },
    lineValue: { color: theme.text, fontSize: 15, fontWeight: '800' },
    lineValueOff: { color: theme.textMuted },
    lengths: { marginTop: 10 },
    note: { color: theme.textMuted, fontSize: 12, marginTop: 10 },

    save: { marginTop: 16 },
    field: { marginTop: 16, marginBottom: -8 },

    subtaskRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
    subtaskText: { flex: 1, color: theme.text, fontSize: 14 },
    subtaskAdd: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      backgroundColor: field,
      borderRadius: 14,
      paddingHorizontal: spacing.md,
    },
    subtaskInput: { flex: 1, height: 46, color: theme.text, fontSize: 14 },
  });
};

export default NewTaskSheet;
