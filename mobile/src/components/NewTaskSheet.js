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
import useSheetBottom from '../hooks/useSheetBottom';
import { radius, spacing, useStyles, useTheme } from '../theme';
import { formatTime } from '../utils/format';
import {
  DEFAULT_LIST,
  GROCERY_SECTIONS,
  PACKING_SECTIONS,
  TIMER_PRESETS,
  listLayout,
  listMeta,
} from '../utils/taskLists';

// "Make sure it gets done": nothing, a reminder that rings at the due time,
// or a timer started later from the task.
const ENSURE = [
  { value: 'none', label: 'Nothing', icon: 'remove-circle-outline' },
  { value: 'reminder', label: 'Reminder', icon: 'alarm-outline' },
  { value: 'timer', label: 'Timer', icon: 'timer-outline' },
];

const AUDIENCES = [
  { value: 'me', label: 'Only me' },
  { value: 'assignees', label: 'The assignees' },
  { value: 'everyone', label: 'Everyone' },
];

// What each kind of list asks for. Groceries and packing are quick items with
// no date unless one is switched on; a bill has an amount instead of a priority.
const fieldsFor = (list) => {
  const layout = listLayout(list);
  if (layout === 'grocery') return { quantity: true, sections: GROCERY_SECTIONS, dueByDefault: false };
  if (layout === 'packing') return { quantity: true, sections: PACKING_SECTIONS, dueByDefault: false };
  if (list === 'bill') return { amount: true, assignees: true, dueByDefault: true };
  if (layout === 'board') return { priority: true, assignees: true, subtasks: true, dueByDefault: true };
  return { priority: true, assignees: true, dueByDefault: true };
};

const priorities = (theme) => [
  { value: 'high', label: 'High', color: theme.danger },
  { value: 'med', label: 'Med', color: theme.warning },
  { value: 'low', label: 'Low', color: theme.success },
];

// Rounds to the next half hour so the default due time is never in the past.
const defaultDueAt = () => {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setMinutes(date.getMinutes() > 30 ? 60 : 30, 0, 0);
  return date;
};

const dateLabel = (date) =>
  date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/**
 * Bottom sheet for creating a task, either from scratch or pre-filled from a
 * chat message the suggest banner picked up.
 *   suggestion: { title, from: { name }, text, at } | null
 *   lists      the group's lists (keys); more than one shows a "List" choice
 *   list       the list the sheet opens on
 *
 * onSubmit(task, ensure): `task` is the createTask payload. `ensure` is what
 * was picked under "Make sure it gets done":
 *   { kind: 'none' } | { kind: 'timer', minutes }
 *   | { kind: 'reminder', audience, earlyMinutes }   (rings at task.dueAt)
 */
const NewTaskSheet = ({ visible, members = [], suggestion, lists = [DEFAULT_LIST], list: openOn, onClose, onSubmit }) => {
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
  const [audience, setAudience] = useState('me');
  const [minutes, setMinutes] = useState(25);
  const fields = fieldsFor(list);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const sheetBottom = useSheetBottom(spacing.lg);

  // Re-seed each time the sheet opens so a new suggestion replaces the old draft.
  useEffect(() => {
    if (!visible) return;
    setTitle(suggestion?.title ?? '');
    setPriority('high');
    setAssignees([]);
    setDueAt(defaultDueAt());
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
    setAudience('me');
    setMinutes(25);
  }, [visible, suggestion]);

  // The list decides which fields there are, and whether a date starts on. A
  // reminder is the default whenever there is a due time to ring at.
  useEffect(() => {
    if (!visible) return;
    const next = fieldsFor(list);
    setHasDue(next.dueByDefault);
    setEnsure(next.dueByDefault ? 'reminder' : 'none');
    setSection(next.sections ? next.sections[next.sections.length - 1].key : '');
    setCalendarOpen(false);
  }, [visible, list]);

  const pickEnsure = (value) => {
    setEnsure(value);
    // A reminder rings at the due time, so it needs one.
    if (value === 'reminder') setHasDue(true);
  };

  const toggleDue = () => {
    setHasDue((on) => {
      if (on && ensure === 'reminder') setEnsure('none');
      return !on;
    });
    setCalendarOpen(false);
  };

  const addSubtask = () => {
    const text = newSubtask.trim();
    if (!text || subtasks.length >= 20) return;
    setSubtasks((prev) => [...prev, text]);
    setNewSubtask('');
  };

  const toggleAssignee = (memberId) => {
    setAssignees((prev) =>
      prev.includes(memberId) ? prev.filter((id) => id !== memberId) : [...prev, memberId]
    );
  };

  const shiftDate = (days) => {
    setDueAt((prev) => {
      const next = new Date(prev);
      next.setDate(next.getDate() + days);
      return next;
    });
  };

  const shiftTime = (minutes) => {
    setDueAt((prev) => {
      const next = new Date(prev);
      next.setMinutes(next.getMinutes() + minutes);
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
    if (ensure === 'reminder' && dueAt.getTime() <= Date.now()) {
      setError('Pick a due time in the future for the reminder');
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
            }
          : ensure === 'timer'
            ? { kind: 'timer', minutes }
            : { kind: 'none' }
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        {/* Behind the sheet, so a tap outside closes it. Not around the sheet: on
            Android a pressable ancestor takes slow drags away from the native
            scroll views inside, leaving only flicks (see FormSheet). */}
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.sheetWrap}
        >
          <View style={[styles.sheet, { paddingBottom: sheetBottom }]}>
            <View style={styles.grabber} />

            <View style={styles.headerRow}>
              <View style={styles.headerText}>
                <Text style={styles.title}>{fields.quantity ? 'New Item' : 'New Task'}</Text>
                <Text style={styles.subtitle}>
                  {suggestion ? 'Auto-detected from chat' : `Add to ${listMeta(list).label}`}
                </Text>
              </View>
              <TouchableOpacity style={styles.closeButton} onPress={onClose} activeOpacity={0.7}>
                <Ionicons name="close" size={18} color={theme.text} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.body}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {suggestion?.from && (
                <View style={styles.quote}>
                  <Avatar name={suggestion.from.name} size={28} solid />
                  <View style={styles.quoteBody}>
                    <Text style={styles.quoteMeta}>
                      Mentioned by {suggestion.from.name}
                      {suggestion.at ? ` · ${formatTime(suggestion.at)}` : ''}
                    </Text>
                    <Text style={styles.quoteText} numberOfLines={2}>
                      “{suggestion.text}”
                    </Text>
                  </View>
                </View>
              )}

              {lists.length > 1 ? (
                <>
                  <Text style={styles.label}>List</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll}>
                    <View style={styles.chipRow}>
                      {lists.map((key) => {
                        const active = key === list;
                        return (
                          <TouchableOpacity
                            key={key}
                            style={[styles.chip, active && styles.chipActive]}
                            activeOpacity={0.8}
                            onPress={() => setList(key)}
                          >
                            <Text style={[styles.chipText, active && styles.chipTextActive]}>
                              {listMeta(key).label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </ScrollView>
                </>
              ) : null}

              <Text style={styles.label}>{fields.quantity ? 'Item' : 'Task Title'}</Text>
              <TextField
                value={title}
                onChangeText={(text) => {
                  setTitle(text);
                  if (error) setError('');
                }}
                placeholder={fields.quantity ? 'What is needed?' : 'What needs doing?'}
                error={error || undefined}
              />

              {fields.quantity ? (
                <>
                  <Text style={styles.label}>Quantity</Text>
                  <TextField value={quantity} onChangeText={setQuantity} placeholder="e.g. 2 kg, 1 dozen" />
                </>
              ) : null}

              {fields.sections ? (
                <>
                  <Text style={styles.label}>{listLayout(list) === 'grocery' ? 'Aisle' : 'Who packs it'}</Text>
                  <View style={styles.chipWrap}>
                    {fields.sections.map((option) => {
                      const active = section === option.key;
                      return (
                        <TouchableOpacity
                          key={option.key}
                          style={[styles.chip, active && styles.chipActive]}
                          activeOpacity={0.8}
                          onPress={() => setSection(option.key)}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>
                            {option.label.split(':')[0]}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </>
              ) : null}

              {fields.amount ? (
                <>
                  <Text style={styles.label}>Amount (₹)</Text>
                  <TextField
                    value={amount}
                    onChangeText={setAmount}
                    placeholder="e.g. 18000"
                    keyboardType="numeric"
                  />
                </>
              ) : null}

              {fields.priority ? (
              <>
              <Text style={styles.label}>Priority</Text>
              <View style={styles.row}>
                {priorities(theme).map((option) => {
                  const active = priority === option.value;
                  return (
                    <TouchableOpacity
                      key={option.value}
                      style={[
                        styles.priority,
                        active && { borderColor: option.color, backgroundColor: `${option.color}1F` },
                      ]}
                      activeOpacity={0.8}
                      onPress={() => setPriority(option.value)}
                    >
                      <View style={[styles.priorityDot, { backgroundColor: option.color }]} />
                      <Text style={[styles.priorityText, active && { color: theme.text }]}>
                        {option.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              </>
              ) : null}

              {fields.subtasks ? (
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
                      placeholderTextColor={theme.placeholder}
                      onSubmitEditing={addSubtask}
                      returnKeyType="done"
                      maxLength={200}
                    />
                    <TouchableOpacity onPress={addSubtask} hitSlop={8} accessibilityLabel="Add the step">
                      <Ionicons name="add-circle" size={24} color={theme.accentGreen} />
                    </TouchableOpacity>
                  </View>
                </>
              ) : null}

              {fields.assignees ? (
              <>
              <Text style={styles.label}>Assign To</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.row}>
                  {members.map((member) => {
                    const active = assignees.includes(member._id);
                    return (
                      <TouchableOpacity
                        key={member._id}
                        activeOpacity={0.8}
                        onPress={() => toggleAssignee(member._id)}
                        style={styles.assignee}
                      >
                        <Avatar
                          name={member.name}
                          size={40}
                          solid
                          style={active ? styles.assigneeActive : styles.assigneeIdle}
                        />
                        {active && <View style={styles.assigneeMark} />}
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </ScrollView>
              </>
              ) : null}

              <TouchableOpacity
                style={styles.switchRow}
                activeOpacity={0.8}
                onPress={toggleDue}
                accessibilityRole="switch"
                accessibilityState={{ checked: hasDue }}
              >
                <Text style={styles.switchLabel}>Due date</Text>
                <View style={[styles.switchTrack, hasDue && styles.switchTrackOn]}>
                  <View style={[styles.switchThumb, hasDue && styles.switchThumbOn]} />
                </View>
              </TouchableOpacity>

              {hasDue ? (
              <View style={styles.dueRow}>
                <View style={styles.dueColumn}>
                  <Text style={styles.label}>Due Date</Text>
                  <View style={styles.stepper}>
                    <TouchableOpacity onPress={() => shiftDate(-1)} style={styles.stepButton}>
                      <Ionicons name="chevron-back" size={16} color={theme.textMuted} />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.stepValue}
                      onPress={() => setCalendarOpen((open) => !open)}
                      activeOpacity={0.7}
                    >
                      <Ionicons name="calendar-outline" size={14} color={theme.accentGreen} />
                      <Text style={styles.stepText}>{dateLabel(dueAt)}</Text>
                      <Ionicons
                        name={calendarOpen ? 'chevron-up' : 'chevron-down'}
                        size={12}
                        color={theme.textMuted}
                      />
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => shiftDate(1)} style={styles.stepButton}>
                      <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                    </TouchableOpacity>
                  </View>
                </View>

                <View style={styles.dueColumn}>
                  <Text style={styles.label}>Due Time</Text>
                  <View style={styles.stepper}>
                    <TouchableOpacity onPress={() => shiftTime(-30)} style={styles.stepButton}>
                      <Ionicons name="chevron-back" size={16} color={theme.textMuted} />
                    </TouchableOpacity>
                    <View style={styles.stepValue}>
                      <Ionicons name="time-outline" size={14} color={theme.accentGreen} />
                      <Text style={styles.stepText}>{formatTime(dueAt)}</Text>
                    </View>
                    <TouchableOpacity onPress={() => shiftTime(30)} style={styles.stepButton}>
                      <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
              ) : null}

              {hasDue && calendarOpen ? (
                <CalendarPanel
                  value={dueAt}
                  onChange={setDueAt}
                  onDone={() => setCalendarOpen(false)}
                />
              ) : null}

              <Text style={styles.label}>Make sure it gets done</Text>
              <View style={styles.row}>
                {ENSURE.map((option) => {
                  const active = ensure === option.value;
                  return (
                    <TouchableOpacity
                      key={option.value}
                      style={[styles.priority, active && styles.ensureActive]}
                      activeOpacity={0.8}
                      onPress={() => pickEnsure(option.value)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active }}
                    >
                      <Ionicons
                        name={option.icon}
                        size={15}
                        color={active ? theme.accentGreen : theme.textMuted}
                      />
                      <Text style={[styles.priorityText, active && { color: theme.text }]}>{option.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {ensure === 'reminder' ? (
                <View style={styles.ensureBox}>
                  <Text style={styles.ensureNote}>
                    Rings like an alarm on {dateLabel(dueAt)} at {formatTime(dueAt)}.
                  </Text>
                  <TouchableOpacity
                    style={styles.switchRow}
                    activeOpacity={0.8}
                    onPress={() => setEarly((on) => !on)}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: early }}
                  >
                    <Text style={styles.switchLabel}>Also ring 1 hour before</Text>
                    <View style={[styles.switchTrack, early && styles.switchTrackOn]}>
                      <View style={[styles.switchThumb, early && styles.switchThumbOn]} />
                    </View>
                  </TouchableOpacity>
                  <Text style={styles.label}>Who hears it</Text>
                  <View style={styles.chipWrap}>
                    {AUDIENCES.filter((option) => option.value !== 'assignees' || fields.assignees).map((option) => {
                      const active = audience === option.value;
                      return (
                        <TouchableOpacity
                          key={option.value}
                          style={[styles.chip, active && styles.chipActive]}
                          activeOpacity={0.8}
                          onPress={() => setAudience(option.value)}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>{option.label}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {ensure === 'timer' ? (
                <View style={styles.ensureBox}>
                  <Text style={styles.ensureNote}>Start it from the task when you sit down to do it.</Text>
                  <View style={styles.chipWrap}>
                    {TIMER_PRESETS.map((preset) => {
                      const active = minutes === preset;
                      return (
                        <TouchableOpacity
                          key={preset}
                          style={[styles.chip, active && styles.chipActive]}
                          activeOpacity={0.8}
                          onPress={() => setMinutes(preset)}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>{preset} min</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              ) : null}
            </ScrollView>

            <GradientButton
              title={fields.quantity ? 'Add to list' : 'Save Task'}
              onPress={submit}
              loading={saving}
              glow
              style={styles.save}
            />
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'flex-end' },
  sheetWrap: { maxHeight: '92%' },
  sheet: {
    backgroundColor: theme.sheet,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderColor: theme.border,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.lg,
  },
  grabber: {
    alignSelf: 'center',
    width: 42,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.overlayBold,
    marginTop: spacing.sm,
    marginBottom: spacing.md,
  },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start' },
  headerText: { flex: 1 },
  title: { color: theme.text, fontSize: 22, fontWeight: '800' },
  subtitle: { color: theme.textMuted, fontSize: 12, marginTop: 2 },
  closeButton: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: theme.overlay,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { marginTop: spacing.md },

  quote: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.md,
    padding: spacing.sm + 2,
    marginBottom: spacing.md,
  },
  quoteBody: { flex: 1, marginLeft: spacing.sm },
  quoteMeta: { color: theme.textMuted, fontSize: 11 },
  quoteText: { color: theme.text, fontSize: 12, fontStyle: 'italic', marginTop: 2 },

  label: {
    color: theme.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    textTransform: 'uppercase',
    marginBottom: spacing.sm,
  },
  row: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md },

  priority: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
    borderRadius: radius.md,
    paddingVertical: spacing.sm + 2,
  },
  priorityDot: { width: 8, height: 8, borderRadius: 4 },
  priorityText: { color: theme.textMuted, fontSize: 13, fontWeight: '600' },

  assignee: { position: 'relative' },
  assigneeIdle: { opacity: 0.45 },
  assigneeActive: { opacity: 1 },
  assigneeMark: {
    position: 'absolute',
    bottom: -5,
    alignSelf: 'center',
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: theme.accentFill,
  },

  dueRow: { flexDirection: 'row', gap: spacing.sm },
  dueColumn: { flex: 1 },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.md,
    paddingHorizontal: 2,
    paddingVertical: spacing.sm,
    marginBottom: spacing.md,
  },
  stepButton: { paddingHorizontal: 6, paddingVertical: 2 },
  stepValue: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  stepText: { color: theme.text, fontSize: 12, fontWeight: '600' },

  save: { marginTop: spacing.sm },

  chipScroll: { marginBottom: spacing.md },
  chipRow: { flexDirection: 'row', gap: spacing.sm },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.md },
  chip: {
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  chipActive: { backgroundColor: theme.accentFill, borderColor: theme.accentFill },
  chipText: { color: theme.textMuted, fontSize: 13, fontWeight: '700' },
  chipTextActive: { color: '#04121C' },

  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  switchLabel: { color: theme.text, fontSize: 14, fontWeight: '600' },
  switchTrack: {
    width: 44,
    height: 26,
    borderRadius: 13,
    backgroundColor: theme.overlayStrong,
    padding: 3,
  },
  switchTrackOn: { backgroundColor: theme.accentFill },
  switchThumb: { width: 20, height: 20, borderRadius: 10, backgroundColor: '#FFFFFF' },
  switchThumbOn: { alignSelf: 'flex-end' },

  ensureActive: { borderColor: theme.accentGreen, backgroundColor: `${theme.accentGreen}1F` },
  ensureBox: {
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
    borderRadius: radius.md,
    padding: spacing.md,
    paddingBottom: 0,
    marginBottom: spacing.md,
  },
  ensureNote: { color: theme.textMuted, fontSize: 12, lineHeight: 17, marginBottom: spacing.md },

  subtaskRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
  subtaskText: { flex: 1, color: theme.text, fontSize: 14 },
  subtaskAdd: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.md,
  },
  subtaskInput: { flex: 1, height: 44, color: theme.text, fontSize: 14 },
});

export default NewTaskSheet;
