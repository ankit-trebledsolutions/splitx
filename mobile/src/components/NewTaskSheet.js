import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  View,
  Text,
  TextInput,
  Modal,
  Pressable,
  ScrollView,
  Switch,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import TextField from './TextField';
import GradientButton from './GradientButton';
import Avatar from './Avatar';
import DateTimeFields from './DateTimeFields';
import SegmentChoice from './SegmentChoice';
import TimerLengths from './TimerLengths';
import { firstNameOf, tasksLook } from './tasksUi';
import useSheetBottom from '../hooks/useSheetBottom';
import useSheetFrame from '../hooks/useSheetFrame';
import useSheetDrag from '../hooks/useSheetDrag';
import useScrollReveal, { Reveal, RevealContext } from '../hooks/useScrollReveal';
import { spacing, useStyles, useTheme } from '../theme';
import { formatTime } from '../utils/format';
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

// Personal mode (Just me, design screen 12) words the three cards this way.
const ENSURE_PERSONAL = {
  none: { label: 'Nothing', emoji: '\u{1F515}', hint: null },
  reminder: { label: 'Reminder', emoji: '\u23F0', hint: 'rings like an alarm' },
  timer: { label: 'Timer', emoji: '\u23F1\uFE0F', hint: null },
};

// The task comes back: the server makes the next one when this one is done.
const REPEATS = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
];

// The priority row of personal mode, as drawn: Low · Med · High.
const PRIORITY_ROW = [
  { value: 'low', label: 'Low' },
  { value: 'med', label: 'Med' },
  { value: 'high', label: 'High' },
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

// "Today · 9:00 PM", "Tomorrow · 10:00 AM", "Sat 6 Dec · 10:00 AM"
const dueLabelOf = (date) => {
  const day0 = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day0(date) - day0(new Date())) / 86400000);
  const day =
    days === 0
      ? 'Today'
      : days === 1
        ? 'Tomorrow'
        : date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  return `${day} \u00B7 ${formatTime(date)}`;
};

// A subtask as the server takes it: with its id when it has one, so the
// server keeps the same subtask rather than making a new one.
const subtaskPayload = (s) => ({ ...(s._id ? { _id: s._id } : {}), title: s.title, done: Boolean(s.done) });

/**
 * Bottom sheet for creating a task, either from scratch or pre-filled from a
 * chat message the suggest banner picked up, and for changing one. Drawn as
 * "Adding a task" in the Tasks concept: the title, a row of chips (list, who,
 * how urgent, repeat), the date and time (the reminder sheet's own chips and
 * pickers), three cards under "Make sure it gets done", and who is reminded.
 *   suggestion: { title, from: { name }, text, at } | null
 *   lists      the group's lists (keys); more than one adds a list chip
 *   list       the list the sheet opens on
 *
 * Editing: pass `task` (the saved task) and the sheet opens filled in, the
 * same sheet as "+ Task", titled "Edit task". `reminder` is the task's
 * reminder when it has one, so who is reminded and the early ring show as
 * they are. onSubmit then gets the changed fields of the task alone, with
 * `ensure` as below; `onDelete` adds "Delete task" under the form, and
 * `onStartTimer(minutes)` a way to start the timer straight away.
 *
 * onSubmit(task, ensure): `task` is the createTask payload (or the changes).
 * `ensure` is what was picked under "Make sure it gets done":
 *   { kind: 'none' } | { kind: 'timer', minutes }
 *   | { kind: 'reminder', audience, earlyMinutes, repeatWeekly }   (rings at task.dueAt)
 *
 * `personal` (Just me): a task in no group. No assignees and no "who is
 * reminded" (it rings for its owner alone), a "Just me" mark at the top, and
 * the due time, priority, checklist and notes as rows (design screen 12).
 * Either kind can repeat daily, weekly or monthly: `repeat` in the payload.
 * repeatWeekly stays only for a group reminder that already repeats weekly
 * from before, and only while its task is left on Weekly.
 *
 * Pull the grabber or the title down to close it. A picker opened inside
 * scrolls itself into sight.
 */
const NewTaskSheet = ({
  visible,
  members = [],
  suggestion,
  lists = [DEFAULT_LIST],
  list: openOn,
  task: editing = null,
  reminder = null,
  onClose,
  onSubmit,
  onDelete,
  onStartTimer,
  personal = false,
}) => {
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
  // [{ title, done, _id? }]
  const [subtasks, setSubtasks] = useState([]);
  const [newSubtask, setNewSubtask] = useState('');
  const [ensure, setEnsure] = useState('reminder');
  const [early, setEarly] = useState(false);
  // null | 'daily' | 'weekly' | 'monthly'
  const [repeatEvery, setRepeatEvery] = useState(null);
  // The task's reminder repeats weekly from before task repeats existed.
  const legacyWeekly = useRef(false);
  const [notes, setNotes] = useState('');
  // Personal mode: the date and time pickers, and the checklist and notes, open under their rows.
  const [dueOpen, setDueOpen] = useState(false);
  const [extrasOpen, setExtrasOpen] = useState(false);
  const [audience, setAudience] = useState('me');
  const [minutes, setMinutes] = useState(25);
  // Which chip's choices are open under the row: 'list' | 'assign' | null
  const [panel, setPanel] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // The due time the task had when the sheet opened, to tell whether the
  // reminder has to move.
  const dueBefore = useRef(null);
  const sheetBottom = useSheetBottom(spacing.md);
  // Keeps the sheet between the status bar and the keyboard, so the form
  // scrolls and the button stays in reach.
  const frame = useSheetFrame();
  const drag = useSheetDrag({ visible, onClose });
  const reveal = useScrollReveal();
  // Parts that open because of a tap scroll into sight; the same parts being
  // there when the sheet opens do not move it.
  const armed = useRef(false);
  const revealOnTap = (node) => {
    if (armed.current) reveal.reveal(node);
  };
  const tapped = () => {
    armed.current = true;
  };
  const fields = fieldsFor(list);

  // Re-seed each time the sheet opens so a new suggestion replaces the old draft.
  useEffect(() => {
    if (!visible) return;
    armed.current = false;
    setPanel(null);
    setError('');
    setSaving(false);
    setNewSubtask('');
    if (editing) {
      const kind = editing.alert?.kind;
      setTitle(editing.title ?? '');
      setPriority(editing.priority ?? 'med');
      setAssignees((editing.assignees ?? []).map((person) => String(person?._id ?? person)));
      setDueAt(editing.dueAt ? new Date(editing.dueAt) : defaultDueAt());
      setHasDue(Boolean(editing.dueAt));
      dueBefore.current = editing.dueAt ? new Date(editing.dueAt).getTime() : null;
      setList(listOf(editing));
      setQuantity(editing.quantity ?? '');
      setSection(editing.section ?? '');
      setAmount(editing.amount != null ? String(editing.amount) : '');
      setSubtasks((editing.subtasks ?? []).map((s) => ({ _id: s._id, title: s.title, done: Boolean(s.done) })));
      setEnsure(kind === 'reminder' ? 'reminder' : kind === 'timer' ? 'timer' : 'none');
      setMinutes(kind === 'timer' && editing.alert.minutes ? editing.alert.minutes : 25);
      setEarly(false);
      setRepeatEvery(editing.repeat ?? null);
      legacyWeekly.current = false;
      setNotes(editing.notes ?? '');
      setDueOpen(false);
      setExtrasOpen(Boolean(editing.notes) || (editing.subtasks ?? []).length > 0);
      setAudience(personal ? 'me' : editing.assignees?.length ? 'assignees' : 'me');
      return;
    }
    dueBefore.current = null;
    setTitle(suggestion?.title ?? '');
    setPriority('high');
    setAssignees([]);
    setDueAt(defaultDueAt());
    const first = lists.includes(openOn) ? openOn : lists[0] ?? DEFAULT_LIST;
    setList(first);
    setQuantity('');
    setAmount('');
    setSubtasks([]);
    setEarly(false);
    setRepeatEvery(null);
    legacyWeekly.current = false;
    setNotes('');
    setDueOpen(false);
    setExtrasOpen(false);
    setMinutes(25);
  }, [visible, suggestion, editing]);

  // The task's reminder, once the host has it: who it rings for, whether it
  // rings early and weekly, as they are now.
  useEffect(() => {
    if (!visible || !editing || !reminder) return;
    setAudience(reminder.scope === 'me' ? 'me' : reminder.audience === 'assignees' ? 'assignees' : 'everyone');
    setEarly(Boolean(reminder.earlyMinutes));
    // A reminder that repeats weekly by itself shows as a weekly task.
    if (reminder.repeatWeekly && !editing.repeat) {
      legacyWeekly.current = true;
      setRepeatEvery('weekly');
    }
  }, [visible, editing, reminder]);

  // The list decides which fields there are, and whether a date starts on. A
  // reminder is the default whenever there is a due time to ring at.
  useEffect(() => {
    // A saved task keeps what it has.
    if (!visible || editing) return;
    const next = fieldsFor(list);
    setHasDue(next.dueByDefault);
    setEnsure(next.dueByDefault ? 'reminder' : 'none');
    // A bill "rings everyone on the due date" unless told otherwise.
    setAudience(next.everyone && !personal ? 'everyone' : 'me');
    setSection(next.sections ? next.sections[next.sections.length - 1].key : '');
  }, [visible, list, editing]);

  const togglePanel = (name) => {
    tapped();
    setPanel((open) => (open === name ? null : name));
  };

  const pickEnsure = (value) => {
    tapped();
    setEnsure(value);
    // A reminder rings at the due time, so it needs one.
    if (value === 'reminder') setHasDue(true);
  };

  const addDue = () => {
    tapped();
    setHasDue(true);
    if (error) setError('');
  };

  const clearDue = () => {
    setHasDue(false);
    setDueOpen(false);
    if (ensure === 'reminder') setEnsure('none');
    // A repeat moves the due date on, so it needs one.
    setRepeatEvery(null);
  };

  // Tapping the lit one again turns repeating off.
  const pickRepeat = (value) => {
    tapped();
    setRepeatEvery((current) => (current === value ? null : value));
    if (value !== repeatEvery) setHasDue(true);
  };

  const cyclePriority = () => {
    const index = PRIORITIES.findIndex((option) => option.value === priority);
    setPriority(PRIORITIES[(index + 1) % PRIORITIES.length].value);
  };

  const addSubtask = () => {
    const text = newSubtask.trim();
    if (!text || subtasks.length >= 20) return;
    setSubtasks((prev) => [...prev, { title: text, done: false }]);
    setNewSubtask('');
  };

  const toggleSubtask = (index) =>
    setSubtasks((prev) => prev.map((s, i) => (i === index ? { ...s, done: !s.done } : s)));

  const toggleAssignee = (memberId) => {
    setAssignees((prev) => {
      const next = prev.includes(memberId) ? prev.filter((id) => id !== memberId) : [...prev, memberId];
      // Someone was given the task: the reminder is theirs to hear, as drawn.
      if (next.length && !prev.length && audience === 'me') setAudience('assignees');
      if (!next.length && audience === 'assignees') setAudience('me');
      return next;
    });
  };

  const changeDue = (next) => {
    setDueAt(next);
    if (error) setError('');
  };

  const ensurePayload = () =>
    ensure === 'reminder'
      ? {
          kind: 'reminder',
          // "The assignees" with nobody picked would ring for no one but me anyway.
          audience: personal || (audience === 'assignees' && !assignees.length) ? 'me' : audience,
          earlyMinutes: early ? 60 : null,
          // The task repeating makes each next one its own reminder; only an
          // old weekly reminder left on Weekly keeps repeating by itself.
          repeatWeekly: legacyWeekly.current && repeatEvery === 'weekly',
        }
      : ensure === 'timer'
        ? { kind: 'timer', minutes }
        : { kind: 'none' };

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
    // A reminder can only be set for a time still to come. One that is
    // already there and keeps its time is left as it is.
    const reminderMoves =
      !editing || editing.alert?.kind !== 'reminder' || dueAt.getTime() !== dueBefore.current;
    if (ensure === 'reminder' && hasDue && reminderMoves && dueAt.getTime() <= Date.now()) {
      setError('Pick a time in the future for the reminder');
      return;
    }
    const pending = newSubtask.trim();
    const allSubtasks = pending ? [...subtasks, { title: pending, done: false }] : subtasks;
    // An old weekly reminder left on Weekly keeps doing the repeating itself.
    const repeatValue = legacyWeekly.current && repeatEvery === 'weekly' ? null : repeatEvery;
    const checklist = fields.subtasks || personal;
    setSaving(true);
    try {
      if (editing) {
        const showSubtasks = checklist || (editing.subtasks ?? []).length > 0;
        await onSubmit(
          {
            title: title.trim(),
            ...(fields.priority ? { priority } : {}),
            ...(fields.assignees ? { assignees } : {}),
            dueAt: hasDue ? dueAt.toISOString() : null,
            ...(fields.quantity ? { quantity: quantity.trim() } : {}),
            ...(fields.sections && section ? { section } : {}),
            ...(fields.amount && amount.trim() ? { amount: rupees } : {}),
            ...(showSubtasks ? { subtasks: allSubtasks.map(subtaskPayload) } : {}),
            ...(repeatValue !== (editing.repeat ?? null) ? { repeat: repeatValue } : {}),
            ...(personal && notes.trim() !== (editing.notes ?? '') ? { notes: notes.trim() } : {}),
          },
          ensurePayload()
        );
        return;
      }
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
          ...(checklist && allSubtasks.length
            ? { subtasks: allSubtasks.map((s) => ({ title: s.title, done: false })) }
            : {}),
          ...(repeatValue ? { repeat: repeatValue } : {}),
          ...(personal && notes.trim() ? { notes: notes.trim() } : {}),
          source: suggestion?.source,
        },
        ensurePayload()
      );
    } finally {
      setSaving(false);
    }
  };

  const picked = members.filter((member) => assignees.includes(String(member._id)));
  const assigneeLabel = picked.length
    ? `${firstNameOf(picked[0])}${picked.length > 1 ? ` +${picked.length - 1}` : ''}`
    : 'Assign';
  const priorityNow = PRIORITIES.find((option) => option.value === priority) ?? PRIORITIES[0];
  // As on the reminder sheet: Everyone | Just Me, and the people the task
  // was given to when there are any.
  const audiences = [
    { value: 'everyone', label: 'Everyone', icon: 'people-outline' },
    { value: 'me', label: 'Just Me', icon: 'person-outline' },
    ...(fields.assignees && assignees.length
      ? [
          {
            value: 'assignees',
            label: picked.length === 1 ? firstNameOf(picked[0]) : 'Assigned',
            icon: 'person-add-outline',
          },
        ]
      : []),
  ];
  // Personal mode keeps the checklist under its own row, further down.
  const showSubtasks = !personal && (fields.subtasks || (editing && subtasks.length > 0));
  const showChips = (lists.length > 1 && !editing && !personal) || (!personal && (fields.assignees || fields.priority));
  const taskDone = editing?.status === 'done';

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
          <Animated.View
            style={[styles.sheet, { paddingBottom: frame.keyboardOpen ? spacing.md : sheetBottom }, drag.sheetStyle]}
          >
            {/* The top of the sheet: pull it down to close. */}
            <View {...drag.handleProps}>
              <View style={styles.grabber} />
              <View style={styles.titleRow}>
                <Text style={styles.title}>
                  {editing ? (fields.quantity ? 'Edit item' : 'Edit task') : fields.quantity ? 'New item' : 'New task'}
                </Text>
                {personal ? (
                  <View style={styles.justMe}>
                    <Text style={styles.justMeText}>{'\u{1F64B} Just me'}</Text>
                  </View>
                ) : null}
              </View>
            </View>

            <View style={styles.bodyFrame} {...reveal.frameProps}>
            <ScrollView
              style={styles.body}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              nestedScrollEnabled
              {...reveal.scrollProps}
            >
             <RevealContext.Provider value={reveal.reveal}>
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

              {showChips ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll} keyboardShouldPersistTaps="handled">
                  <View style={styles.chipRow}>
                    {lists.length > 1 && !editing
                      ? chip('list', listMeta(list).emoji, listMeta(list).label, { on: panel === 'list', onPress: () => togglePanel('list') })
                      : null}
                    {fields.assignees
                      ? chip('assign', '\u{1F464}', assigneeLabel, { on: picked.length > 0, onPress: () => togglePanel('assign') })
                      : null}
                    {fields.priority ? chip('priority', priorityNow.emoji, priorityNow.label, { onPress: cyclePriority }) : null}
                  </View>
                </ScrollView>
              ) : null}

              {panel === 'list' ? (
                <Reveal key="list" reveal={revealOnTap}>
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
                </Reveal>
              ) : null}

              {panel === 'assign' ? (
                <Reveal key="assign" reveal={revealOnTap}>
                  <View style={styles.panel}>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                      <View style={styles.people}>
                        {members.map((member) => {
                          const active = assignees.includes(String(member._id));
                          return (
                            <TouchableOpacity
                              key={member._id}
                              activeOpacity={0.8}
                              onPress={() => toggleAssignee(String(member._id))}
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
                        {!members.length ? <Text style={styles.note}>Loading the group…</Text> : null}
                      </View>
                    </ScrollView>
                  </View>
                </Reveal>
              ) : null}

              {/* Personal mode: "📅 Due   Tomorrow · 10:00 AM", the pickers open under it. */}
              {personal ? (
                <TouchableOpacity
                  style={[styles.line, styles.lineFirst]}
                  activeOpacity={0.8}
                  onPress={() => {
                    tapped();
                    if (!hasDue) setHasDue(true);
                    setDueOpen((open) => !(open && hasDue));
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Due date and time"
                >
                  <Text style={styles.lineLabel}>{'\u{1F4C5}  Due'}</Text>
                  <Text style={styles.lineValue}>{hasDue ? dueLabelOf(dueAt) : 'No date'}</Text>
                </TouchableOpacity>
              ) : null}
              {/* The date and time, straight on the form as on the reminder sheet. */}
              {personal && !(hasDue && dueOpen) ? null : hasDue ? (
                <Reveal key="due" reveal={revealOnTap}>
                  <DateTimeFields value={dueAt} onChange={changeDue} labelStyle={styles.dueLabel} allowPast={Boolean(editing)} />
                  <View style={styles.dueFoot}>
                    <Text style={styles.dueHint}>Tap the date or the time to set it exactly.</Text>
                    <TouchableOpacity onPress={clearDue} hitSlop={8} accessibilityRole="button" accessibilityLabel="No date">
                      <Text style={styles.noDateText}>No date</Text>
                    </TouchableOpacity>
                  </View>
                </Reveal>
              ) : (
                <TouchableOpacity style={styles.addDate} activeOpacity={0.8} onPress={addDue} accessibilityRole="button">
                  <Ionicons name="calendar-outline" size={16} color={theme.accentGreen} />
                  <Text style={styles.addDateText}>Add a date and time</Text>
                </TouchableOpacity>
              )}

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

              {showSubtasks ? (
                <>
                  <Text style={styles.label}>
                    Subtasks
                    {editing && subtasks.length ? `  ·  ${subtasks.filter((s) => s.done).length} of ${subtasks.length} done` : ''}
                  </Text>
                  {subtasks.map((subtask, index) => (
                    <View key={`${subtask._id ?? subtask.title}-${index}`} style={styles.subtaskRow}>
                      {editing ? (
                        <TouchableOpacity
                          onPress={() => toggleSubtask(index)}
                          hitSlop={8}
                          style={[styles.subtaskBox, subtask.done && styles.subtaskBoxDone]}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: subtask.done }}
                          accessibilityLabel={subtask.title}
                        >
                          {subtask.done ? <Ionicons name="checkmark" size={12} color="#04121C" /> : null}
                        </TouchableOpacity>
                      ) : (
                        <Ionicons name="ellipse-outline" size={14} color={theme.textMuted} />
                      )}
                      <Text style={[styles.subtaskText, subtask.done && styles.subtaskTextDone]} numberOfLines={1}>
                        {subtask.title}
                      </Text>
                      <TouchableOpacity
                        hitSlop={8}
                        onPress={() => setSubtasks((prev) => prev.filter((_, i) => i !== index))}
                        accessibilityLabel={`Remove ${subtask.title}`}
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

              <Text style={styles.label}>{personal ? "When it's due" : 'Make sure it gets done'}</Text>
              <View style={styles.ensureRow}>
                {ENSURE.map((base) => {
                  const option = personal
                    ? {
                        ...base,
                        ...ENSURE_PERSONAL[base.value],
                        hint: base.value === 'timer' ? `focus for ${minutes} min` : ENSURE_PERSONAL[base.value].hint,
                      }
                    : base;
                  const active = ensure === option.value;
                  return (
                    <TouchableOpacity
                      key={option.value}
                      style={[styles.ensure, active && styles.ensureOn]}
                      activeOpacity={0.8}
                      onPress={() => pickEnsure(option.value)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active }}
                      accessibilityLabel={option.hint ? `${option.label}: ${option.hint}` : option.label}
                    >
                      {option.emoji ? <Text style={styles.ensureEmoji}>{option.emoji}</Text> : <View style={styles.ensureDash} />}
                      <Text style={styles.ensureLabel}>{option.label}</Text>
                      {option.hint ? <Text style={styles.ensureHint}>{option.hint}</Text> : null}
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* What the card picked brings with it; it scrolls into sight. */}
              {ensure === 'reminder' ? (
                <Reveal key="reminder" reveal={revealOnTap}>
                  <View style={personal ? styles.lineSwitch : styles.switchRow}>
                    <View style={styles.switchBody}>
                      <Text style={personal ? styles.lineLabel : styles.switchTitle}>Also ring 1 hour before</Text>
                      {personal ? null : <Text style={styles.switchMeta}>A heads-up before the due time</Text>}
                    </View>
                    <Switch
                      value={early}
                      onValueChange={setEarly}
                      trackColor={{ false: theme.overlayStrong, true: theme.accentFill }}
                      thumbColor="#FFFFFF"
                      ios_backgroundColor="rgba(255,255,255,0.14)"
                      accessibilityLabel="Also ring 1 hour before"
                    />
                  </View>

                  {personal ? null : (
                    <>
                      <Text style={styles.label}>Who should be reminded?</Text>
                      <SegmentChoice options={audiences} value={audience} onChange={setAudience} />
                    </>
                  )}
                </Reveal>
              ) : null}

              {ensure === 'timer' ? (
                <Reveal key="timer" reveal={revealOnTap}>
                  <View style={styles.line}>
                    <Text style={styles.lineLabel}>Timer</Text>
                    <Text style={styles.lineValue}>{minutesLabel(minutes)}</Text>
                  </View>
                  <TimerLengths value={minutes} onChange={setMinutes} live style={styles.lengths} />
                  {editing && onStartTimer && !taskDone ? (
                    <TouchableOpacity
                      style={styles.startNow}
                      activeOpacity={0.85}
                      onPress={() => onStartTimer(minutes)}
                      accessibilityRole="button"
                    >
                      <Ionicons name="play" size={14} color={tasksLook(theme).green} />
                      <Text style={styles.startNowText}>Start the {minutesLabel(minutes)} timer now</Text>
                    </TouchableOpacity>
                  ) : (
                    <Text style={styles.note}>Start it from the task when you sit down to do it.</Text>
                  )}
                </Reveal>
              ) : null}

              {/* 🔁 Repeat   Daily  Weekly  Monthly */}
              <View style={styles.pickRow}>
                <Text style={styles.lineLabel}>{'\u{1F501}  Repeat'}</Text>
                <View style={styles.pickPills}>
                  {REPEATS.map((option) => {
                    const on = repeatEvery === option.value;
                    return (
                      <TouchableOpacity
                        key={option.value}
                        style={[styles.pill, on && styles.pillOn]}
                        activeOpacity={0.8}
                        onPress={() => pickRepeat(option.value)}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: on }}
                        accessibilityLabel={`Repeat ${option.label.toLowerCase()}`}
                      >
                        <Text style={[styles.pillText, on && styles.pillTextOn]}>{option.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {personal && fields.priority ? (
                <View style={styles.pickRow}>
                  <Text style={styles.lineLabel}>Priority</Text>
                  <View style={styles.pickPills}>
                    {PRIORITY_ROW.map((option) => {
                      const on = priority === option.value;
                      return (
                        <TouchableOpacity
                          key={option.value}
                          style={[styles.pill, on && styles.pillOn]}
                          activeOpacity={0.8}
                          onPress={() => setPriority(option.value)}
                          accessibilityRole="radio"
                          accessibilityState={{ selected: on }}
                          accessibilityLabel={`${option.label} priority`}
                        >
                          <Text style={[styles.pillText, on && styles.pillTextOn]}>{option.label}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {personal ? (
                <>
                  <TouchableOpacity
                    style={styles.line}
                    activeOpacity={0.8}
                    onPress={() => {
                      tapped();
                      setExtrasOpen((open) => !open);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Checklist and notes"
                  >
                    <Text style={styles.lineLabel}>{'\u2611 Checklist \u00B7 \u{1F4DD} Notes'}</Text>
                    <Text style={styles.optional}>
                      {subtasks.length || notes.trim()
                        ? [subtasks.length ? `${subtasks.length} step${subtasks.length === 1 ? '' : 's'}` : null, notes.trim() ? 'note' : null]
                            .filter(Boolean)
                            .join(' \u00B7 ')
                        : 'optional'}
                    </Text>
                  </TouchableOpacity>
                  {extrasOpen ? (
                    <Reveal key="extras" reveal={revealOnTap}>
                      {subtasks.map((subtask, index) => (
                        <View key={`${subtask._id ?? subtask.title}-${index}`} style={[styles.subtaskRow, index === 0 && styles.extrasTop]}>
                          <TouchableOpacity
                            onPress={() => toggleSubtask(index)}
                            hitSlop={8}
                            style={[styles.subtaskBox, subtask.done && styles.subtaskBoxDone]}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: subtask.done }}
                            accessibilityLabel={subtask.title}
                          >
                            {subtask.done ? <Ionicons name="checkmark" size={12} color="#04121C" /> : null}
                          </TouchableOpacity>
                          <Text style={[styles.subtaskText, subtask.done && styles.subtaskTextDone]} numberOfLines={1}>
                            {subtask.title}
                          </Text>
                          <TouchableOpacity
                            hitSlop={8}
                            onPress={() => setSubtasks((prev) => prev.filter((_, i) => i !== index))}
                            accessibilityLabel={`Remove ${subtask.title}`}
                          >
                            <Ionicons name="close" size={16} color={theme.textMuted} />
                          </TouchableOpacity>
                        </View>
                      ))}
                      <View style={[styles.subtaskAdd, !subtasks.length && styles.extrasTop]}>
                        <TextInput
                          style={styles.subtaskInput}
                          value={newSubtask}
                          onChangeText={setNewSubtask}
                          placeholder="Add a step to the checklist"
                          placeholderTextColor={theme.textMuted}
                          onSubmitEditing={addSubtask}
                          returnKeyType="done"
                          maxLength={200}
                        />
                        <TouchableOpacity onPress={addSubtask} hitSlop={8} accessibilityLabel="Add the step">
                          <Ionicons name="add-circle" size={24} color={tasksLook(theme).green} />
                        </TouchableOpacity>
                      </View>
                      <TextInput
                        style={styles.notesInput}
                        value={notes}
                        onChangeText={setNotes}
                        placeholder="Notes"
                        placeholderTextColor={theme.textMuted}
                        multiline
                        maxLength={500}
                      />
                    </Reveal>
                  ) : null}
                </>
              ) : null}

              {editing && onDelete ? (
                <TouchableOpacity style={styles.delete} onPress={onDelete} activeOpacity={0.8} accessibilityRole="button">
                  <Ionicons name="trash-outline" size={15} color={theme.coral} />
                  <Text style={styles.deleteText}>{fields.quantity ? 'Delete item' : 'Delete task'}</Text>
                </TouchableOpacity>
              ) : null}
             </RevealContext.Provider>
            </ScrollView>
            </View>

            <GradientButton
              pill
              title={editing ? 'Save changes' : fields.quantity ? 'Add item' : 'Add task'}
              onPress={submit}
              loading={saving}
              style={styles.save}
            />
          </Animated.View>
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
    // With the title under it, the place to grab and pull the sheet down.
    grabber: {
      alignSelf: 'center',
      width: 40,
      height: 5,
      borderRadius: 3,
      backgroundColor: theme.isDark ? '#3A424D' : '#CBD5E1',
      marginTop: 12,
      marginBottom: 18,
    },
    title: { color: theme.text, fontSize: 24, fontWeight: '800', paddingBottom: 2 },
    titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
    // "🙋 Just me" beside the title of a personal task.
    justMe: { backgroundColor: look.greenTint, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5 },
    justMeText: { color: look.green, fontSize: 13, fontWeight: '800' },
    // Shrinks with the sheet, so the body still scrolls inside it.
    bodyFrame: { flexShrink: 1 },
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

    // The DATE / TIME headings of the shared chips, in this sheet's lettering.
    dueLabel: { fontSize: 12, fontWeight: '800', letterSpacing: 1.6, marginTop: 18, marginBottom: 10 },
    dueFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 2 },
    dueHint: { flex: 1, color: theme.textMuted, fontSize: 11 },
    noDateText: { color: theme.textMuted, fontSize: 13, fontWeight: '700' },
    addDate: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      height: 50,
      borderRadius: 16,
      borderWidth: 1.5,
      borderStyle: 'dashed',
      borderColor: look.cardBorder,
      marginTop: 16,
    },
    addDateText: { color: theme.text, fontSize: 14, fontWeight: '700' },

    // As the reminder sheet's "Repeat Reminder" row.
    switchRow: { flexDirection: 'row', alignItems: 'center', marginTop: 16 },
    switchBody: { flex: 1 },
    switchTitle: { color: theme.text, fontSize: 14, fontWeight: '700' },
    switchMeta: { color: theme.textMuted, fontSize: 11, marginTop: 1 },

    startNow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      height: 46,
      borderRadius: 16,
      borderWidth: 1.5,
      borderColor: look.greenBorder,
      backgroundColor: look.greenTint,
      marginTop: 12,
    },
    startNowText: { color: look.green, fontSize: 14, fontWeight: '800' },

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
    lineFirst: { marginTop: 12 },
    lineSwitch: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 58,
      borderRadius: 18,
      backgroundColor: field,
      paddingHorizontal: 18,
      marginTop: 12,
    },
    optional: { color: theme.textMuted, fontSize: 13 },
    // A row with its choices as pills on the right: Repeat, Priority.
    pickRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      minHeight: 62,
      borderRadius: 18,
      backgroundColor: field,
      paddingLeft: 18,
      paddingRight: 10,
      marginTop: 12,
    },
    pickPills: { flexDirection: 'row', gap: 6 },
    pill: {
      height: 38,
      borderRadius: 19,
      borderWidth: 1.5,
      borderColor: look.cardBorder,
      paddingHorizontal: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    pillOn: { borderColor: look.greenBorder, backgroundColor: look.greenTint },
    pillText: { color: theme.text, fontSize: 14, fontWeight: '700' },
    pillTextOn: { color: look.green },
    extrasTop: { marginTop: 12 },
    notesInput: {
      minHeight: 70,
      borderRadius: 14,
      backgroundColor: field,
      color: theme.text,
      fontSize: 14,
      paddingHorizontal: spacing.md,
      paddingTop: 12,
      paddingBottom: 12,
      marginTop: 10,
      textAlignVertical: 'top',
    },
    lengths: { marginTop: 10 },
    note: { color: theme.textMuted, fontSize: 12, marginTop: 10 },

    save: { marginTop: 16 },
    field: { marginTop: 16, marginBottom: -8 },

    subtaskRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
    subtaskText: { flex: 1, color: theme.text, fontSize: 14 },
    subtaskTextDone: { color: theme.textMuted, textDecorationLine: 'line-through' },
    subtaskBox: {
      width: 20,
      height: 20,
      borderRadius: 6,
      borderWidth: 1.5,
      borderColor: theme.textMuted,
      alignItems: 'center',
      justifyContent: 'center',
    },
    subtaskBoxDone: { backgroundColor: look.greenFill, borderColor: look.greenFill },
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
