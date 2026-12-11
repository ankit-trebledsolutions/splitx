import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import FormSheet, { makeSheetStyles } from './FormSheet';
import TextField from './TextField';
import DateTimeFields from './DateTimeFields';
import SegmentChoice from './SegmentChoice';
import Avatar from './Avatar';
import { checkServerFeature, serverHasFeature } from '../api/app.api';
import { radius, spacing, useStyles, useTheme } from '../theme';
import { alarmsSupported, nextRingAt, repeatOf } from '../utils/reminderAlarms';


// The next whole minute by default (2:09 pm -> 2:10 pm), so a reminder for
// "in a couple of minutes" is one nudge of the time away.
const nextMinute = () => {
  const date = new Date();
  date.setSeconds(0, 0);
  date.setMinutes(date.getMinutes() + 1);
  return date;
};
const defaultRemindAt = nextMinute;

// A day picked that is today, with a time already gone (e.g. 10:00 AM in the
// afternoon), moves to the next minute instead of showing an error.
const notPast = (date) => (date.getTime() <= Date.now() ? nextMinute() : date);

// An alarm rings on the minute, so seconds are dropped from whatever comes in.
const onTheMinute = (value) => {
  const date = new Date(value);
  date.setSeconds(0, 0);
  return date;
};

const REPEATS = [
  { key: 'daily', label: 'Daily' },
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
];

/**
 * The reminder sheet, per the add-reminder design. It creates a reminder and
 * edits one:
 *
 *   reminder        the one being edited (the sheet then says "Edit Reminder")
 *   seed            what a new one starts from: { title, subtitle, remindAt }
 *   personal        it belongs to no group, so there is nobody else to remind
 *   canChangeScope  only the person who made a reminder decides who it is for
 *   members         the group's members: "Pick" reminds only the ones chosen
 *   currentUserId   left out of that list (Just Me covers yourself)
 *   onDelete        shows "Delete reminder"
 *   onSwitch        shows "Turn off for me" (or "Turn back on" when `switchedOn`
 *                   is false): the on/off switch of a list that has no switches
 *
 * The date and time chips step by a day or half an hour with their chevrons;
 * tapping the middle of one drops a calendar, or the time wheels, down under
 * them to set it exactly.
 *
 * onSubmit receives only what should be saved; when editing, the time is left
 * out unless it was changed, so renaming an old reminder does not move it.
 */
const ReminderSheet = ({
  visible,
  reminder,
  seed,
  personal = false,
  canChangeScope = true,
  onClose,
  onSubmit,
  onDelete,
  onSwitch,
  switchedOn = true,
  members = [],
  currentUserId = null,
}) => {
  const theme = useTheme();
  const sheetStyles = useStyles(makeSheetStyles);
  const styles = useStyles(makeStyles);
  const editing = Boolean(reminder);

  const [title, setTitle] = useState('');
  const [remindAt, setRemindAt] = useState(defaultRemindAt);
  const [startedAt, setStartedAt] = useState(0);
  const [scope, setScope] = useState('group');
  // Who a "Pick" reminder rings for (member ids).
  const [people, setPeople] = useState([]);
  const [peopleError, setPeopleError] = useState('');
  // null | 'daily' | 'weekly' | 'monthly'
  const [repeat, setRepeat] = useState(null);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [timeError, setTimeError] = useState('');
  const [saving, setSaving] = useState(false);
  // Why the last save failed, shown in the sheet: an alert cannot show over it.
  const [saveError, setSaveError] = useState('');
  // "Pick" needs a server that keeps a reminder to picked people.
  const [pickReady, setPickReady] = useState(() => serverHasFeature('reminderPeople'));

  useEffect(() => {
    if (!visible) return;
    const from = reminder ?? seed ?? {};
    // A repeating reminder is edited at its next turn, not at a date already gone.
    const at = reminder ? nextRingAt(reminder) ?? reminder.remindAt : from.remindAt;
    const start = at ? onTheMinute(at) : defaultRemindAt();
    setTitle(from.title ?? '');
    setRemindAt(start);
    setStartedAt(start.getTime());
    setScope(from.scope ?? 'group');
    setPeople((from.people ?? []).map((person) => String(person?._id ?? person)));
    setPeopleError('');
    setRepeat(repeatOf(from));
    setNotes(from.subtitle ?? '');
    setError('');
    setTimeError('');
    setSaveError('');
    setSaving(false);
  }, [visible, reminder, seed]);

  useEffect(() => {
    if (!visible) return undefined;
    let live = true;
    checkServerFeature('reminderPeople').then((ready) => live && setPickReady(ready));
    return () => {
      live = false;
    };
  }, [visible]);

  // Everyone but me, for "Pick".
  const others = members.filter((member) => member?._id && String(member._id) !== String(currentUserId));

  const timeChanged = !editing || remindAt.getTime() !== startedAt;

  const change = (next) => {
    setRemindAt(next);
    if (timeError) setTimeError('');
  };

  // Under the chips: a nudge, or that the time has gone. An old reminder
  // being renamed keeps its old time, which is not a mistake.
  const past = remindAt.getTime() <= Date.now();
  const whenHint =
    timeError ||
    (past
      ? timeChanged
        ? 'That time has already passed. Pick a later one.'
        : 'Already rang. Pick a new time to ring again.'
      : 'Tap the date or the time to set it exactly.');
  const whenHintIsError = Boolean(timeError) || (past && timeChanged);

  const submit = async () => {
    if (title.trim().length < 2) {
      setError('What should we remind you about?');
      return;
    }
    let ringAt = remindAt;
    // The default (next minute) went by while the title was typed: keep it current.
    if (!editing && remindAt.getTime() === startedAt && remindAt.getTime() <= Date.now()) {
      ringAt = nextMinute();
      setRemindAt(ringAt);
    }
    if (timeChanged && ringAt.getTime() <= Date.now()) {
      setTimeError('That time has already passed. Pick a later one.');
      return;
    }
    if (!personal && scope === 'people' && canChangeScope && !people.length) {
      setPeopleError('Pick who should be reminded.');
      return;
    }
    setSaving(true);
    setSaveError('');
    try {
      await onSubmit({
        title: title.trim(),
        // When editing, an emptied note has to be sent to be cleared.
        subtitle: notes.trim() || (editing ? '' : undefined),
        ...(timeChanged ? { remindAt: ringAt.toISOString() } : {}),
        ...(personal || !canChangeScope ? {} : { scope }),
        ...(!personal && canChangeScope && scope === 'people' ? { people } : {}),
        repeat,
        // What a server from before daily and monthly understands.
        repeatWeekly: repeat === 'weekly',
      });
    } catch (err) {
      setSaveError(err?.message || 'Could not save the reminder. Try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormSheet
      visible={visible}
      title={editing ? 'Edit Reminder' : 'New Reminder'}
      subtitle={
        alarmsSupported
          ? 'Rings like an alarm, even when Daizo is closed'
          : 'Never miss what matters on this trip'
      }
      submitLabel={editing ? 'Save Changes' : 'Save Reminder'}
      saving={saving}
      onClose={onClose}
      onSubmit={submit}
    >
      <Text style={sheetStyles.label}>What is this for?</Text>
      <View style={styles.titleWrap}>
        <TextField
          value={title}
          onChangeText={(text) => {
            setTitle(text);
            if (error) setError('');
          }}
          placeholder="e.g. Book the cab to the airport"
          error={error || undefined}
          maxLength={200}
          inputStyle={styles.titleInput}
        />
        {title.trim().length >= 2 && (
          <Ionicons
            name="checkmark-circle-outline"
            size={18}
            color={theme.accentGreen}
            style={styles.titleCheck}
          />
        )}
      </View>

      <DateTimeFields
        value={remindAt}
        // A day picked that is today keeps a time that has not gone yet.
        onChange={(next, part) => change(part === 'date' ? notPast(next) : next)}
      />

      <Text style={[styles.whenHint, whenHintIsError && styles.whenError]}>{whenHint}</Text>

      {personal ? null : (
        <>
          <Text style={sheetStyles.label}>Who should be reminded?</Text>
          <SegmentChoice
            options={[
              { value: 'group', label: 'Everyone', icon: 'people-outline' },
              { value: 'me', label: 'Just Me', icon: 'person-outline' },
              ...((pickReady && others.length) || scope === 'people' ? [{ value: 'people', label: 'Pick', icon: 'person-add-outline' }] : []),
            ]}
            value={scope}
            onChange={setScope}
            disabled={!canChangeScope}
          />
          {scope === 'people' ? (
            <View style={styles.people}>
              {others.map((member) => {
                const id = String(member._id);
                const on = people.includes(id);
                return (
                  <TouchableOpacity
                    key={id}
                    style={[styles.person, on && styles.personOn]}
                    activeOpacity={0.8}
                    disabled={!canChangeScope}
                    onPress={() => {
                      setPeople((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
                      if (peopleError) setPeopleError('');
                    }}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={`Remind ${member.name}`}
                  >
                    <Avatar name={member.name} uri={member.avatar} size={22} />
                    <Text style={[styles.personText, on && styles.personTextOn]} numberOfLines={1}>
                      {(member.name ?? '').split(' ')[0]}
                    </Text>
                    {on ? <Ionicons name="checkmark" size={14} color={theme.accentGreen} /> : null}
                  </TouchableOpacity>
                );
              })}
              {peopleError ? <Text style={styles.peopleError}>{peopleError}</Text> : null}
            </View>
          ) : null}
        </>
      )}

      {/* Tapping the one picked again makes it ring once. */}
      <View style={styles.repeatRow}>
        <View style={styles.repeatBody}>
          <Text style={styles.repeatTitle}>{'\u{1F501}  Repeat'}</Text>
          <Text style={styles.repeatMeta}>
            {repeat ? (personal ? 'Until you turn it off' : 'In a trip, until the trip ends') : 'Rings once'}
          </Text>
        </View>
        <View style={styles.repeatPills}>
          {REPEATS.map((option) => {
            const on = repeat === option.key;
            return (
              <TouchableOpacity
                key={option.key}
                style={[styles.repeatPill, on && styles.repeatPillOn]}
                activeOpacity={0.8}
                onPress={() => setRepeat(on ? null : option.key)}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`Repeat ${option.label.toLowerCase()}`}
              >
                <Text style={[styles.repeatPillText, on && styles.repeatPillTextOn]}>{option.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <Text style={sheetStyles.label}>Notes (Optional)</Text>
      <TextField
        value={notes}
        onChangeText={setNotes}
        placeholder="Remember to reserve the slot exactly 30 days prior. Tickets sell out in minutes!"
        multiline
        numberOfLines={4}
        textAlignVertical="top"
        maxLength={200}
        inputStyle={styles.notesInput}
      />

      {onSwitch ? (
        <TouchableOpacity style={styles.switchButton} onPress={onSwitch} activeOpacity={0.8} accessibilityRole="button">
          <Ionicons name={switchedOn ? 'notifications-off-outline' : 'notifications-outline'} size={15} color={theme.text} />
          <Text style={styles.switchText}>{switchedOn ? 'Turn off for me' : 'Turn back on'}</Text>
        </TouchableOpacity>
      ) : null}

      {saveError ? <Text style={styles.saveError}>{saveError}</Text> : null}

      {onDelete ? (
        <TouchableOpacity style={styles.delete} onPress={onDelete} activeOpacity={0.8}>
          <Ionicons name="trash-outline" size={15} color={theme.coral} />
          <Text style={styles.deleteText}>Delete reminder</Text>
        </TouchableOpacity>
      ) : null}
    </FormSheet>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  titleWrap: { position: 'relative' },
  titleInput: { paddingRight: 44 },
  titleCheck: { position: 'absolute', right: spacing.md, top: 15 },
  whenHint: { color: theme.textMuted, fontSize: 11, marginBottom: spacing.md },
  whenError: { color: theme.coral },

  repeatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  repeatBody: { flex: 1 },
  repeatTitle: { color: theme.text, fontSize: 14, fontWeight: '700' },
  repeatMeta: { color: theme.textMuted, fontSize: 11, marginTop: 1 },
  repeatPills: { flexDirection: 'row', gap: 6 },
  repeatPill: {
    height: 34,
    borderRadius: 17,
    paddingHorizontal: 11,
    borderWidth: 1.5,
    borderColor: theme.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  repeatPillOn: { borderColor: theme.accentGreen, backgroundColor: theme.isDark ? 'rgba(23,230,149,0.12)' : 'rgba(5,150,105,0.10)' },
  repeatPillText: { color: theme.text, fontSize: 13, fontWeight: '700' },
  repeatPillTextOn: { color: theme.accentGreen },

  notesInput: { minHeight: 96, paddingTop: spacing.md - 2 },

  people: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: -spacing.sm + 2, marginBottom: spacing.md },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 34,
    paddingLeft: 6,
    paddingRight: 12,
    borderRadius: 17,
    borderWidth: 1.5,
    borderColor: theme.border,
  },
  personOn: { borderColor: theme.accentGreen, backgroundColor: theme.isDark ? 'rgba(23,230,149,0.12)' : 'rgba(5,150,105,0.10)' },
  personText: { color: theme.text, fontSize: 13, fontWeight: '700', maxWidth: 110 },
  personTextOn: { color: theme.accentGreen },
  peopleError: { color: theme.coral, fontSize: 11, width: '100%' },
  saveError: { color: theme.coral, fontSize: 13, textAlign: 'center', marginTop: spacing.md },

  delete: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: 'rgba(249,115,98,0.35)',
    backgroundColor: 'rgba(249,115,98,0.08)',
    borderRadius: radius.md,
    paddingVertical: spacing.md - 4,
    marginBottom: spacing.sm,
  },
  deleteText: { color: theme.coral, fontSize: 14, fontWeight: '700' },
  switchButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.md,
    paddingVertical: spacing.md - 4,
    marginBottom: spacing.sm,
  },
  switchText: { color: theme.text, fontSize: 14, fontWeight: '700' },
});

export default ReminderSheet;
