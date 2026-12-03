import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AuthLayout from '../components/AuthLayout';
import TextField from '../components/TextField';
import StepperField from '../components/StepperField';
import DateField from '../components/DateField';
import DestinationFields from '../components/DestinationFields';
import GradientButton from '../components/GradientButton';
import { createGroup } from '../api/groups.api';
import { createTask } from '../api/tasks.api';
import { groupTypeMeta } from '../utils/groupTypes';
import { listMeta, listsForType, starterTasks } from '../utils/taskLists';
import { radius, spacing, useStyles, useTheme } from '../theme';
import AppAlert from '../components/AppAlert';

// The cards of step 1, two to a row. "Start blank" ('other') is drawn apart,
// full width, under them.
const TYPE_CARDS = [
  { value: 'home', label: 'Home', hint: 'Groceries, chores, bills' },
  { value: 'trip', label: 'Trip', hint: 'Plan, pack, split' },
  { value: 'work', label: 'Work', hint: 'A board for the team' },
  { value: 'event', label: 'Event', hint: 'Party, wedding, meet-up' },
  { value: 'family', label: 'Family', hint: 'Health, dates, errands' },
  { value: 'couple', label: 'Couple', hint: 'Just the two of you' },
  { value: 'study', label: 'Study', hint: 'Exams and projects' },
  { value: 'habits', label: 'Habits', hint: 'Keep each other going' },
];

// Kept for screens that list the kinds of group by name.
export const GROUP_TYPES = [...TYPE_CARDS, { value: 'other', label: 'Other' }].map(({ label, value }) => ({
  label,
  value,
}));

const defaultLists = (groupType) =>
  listsForType(groupType)
    .lists.filter((list) => list.on)
    .map((list) => list.key);

/**
 * The starter items of a new group, added one after another per list so they
 * keep their order. The group already exists by now: an item that fails to
 * save is simply missing, and never stops the person getting to their group.
 */
const addStarterTasks = async (group, lists) => {
  const byList = new Map();
  for (const task of starterTasks(group.groupType, lists)) {
    if (!byList.has(task.list)) byList.set(task.list, []);
    byList.get(task.list).push(task);
  }
  await Promise.all(
    [...byList.values()].map(async (tasks) => {
      for (const task of tasks) {
        try {
          await createTask(group._id, task);
        } catch {
          // A server from before lists existed refuses the new fields.
          return;
        }
      }
    })
  );
};

const CreateGroupScreen = ({ navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const [step, setStep] = useState(1);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [groupType, setGroupType] = useState('trip');
  const [lists, setLists] = useState(() => defaultLists('trip'));
  const [totalDays, setTotalDays] = useState(2);
  const [startDate, setStartDate] = useState(null);
  // Where a trip is going, picked from the lists: suggestions and the place
  // search on the trip's tabs are kept to it. Optional: it can be set later from those tabs.
  const [destination, setDestination] = useState({ countryCode: '', stateCode: '' });
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);

  const isTrip = groupType === 'trip';
  const typeLists = listsForType(groupType);

  const pickType = (value) => {
    setGroupType(value);
    setLists(defaultLists(value));
    setErrors({});
  };

  const toggleList = (key) => {
    setErrors({});
    setLists((prev) => {
      const next = prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key];
      // Kept in the order the tabs will show them, whatever order they were tapped in.
      return typeLists.lists.map((list) => list.key).filter((item) => next.includes(item));
    });
  };

  const create = async () => {
    if (!lists.length) {
      setErrors({ lists: 'Switch on at least one list' });
      return;
    }
    setLoading(true);
    try {
      const group = await createGroup({
        name: name.trim(),
        description: description.trim(),
        groupType,
        lists,
        ...(isTrip
          ? {
              totalDays,
              startDate: startDate.toISOString(),
              ...(destination.countryCode ? { destination } : {}),
            }
          : {}),
      });
      await addStarterTasks(group, lists);
      navigation.replace('GroupInvite', { group, isNew: true });
    } catch (err) {
      AppAlert.alert('Could not create group', err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleContinue = () => {
    if (name.trim().length < 2) {
      setErrors({ name: 'Group name must be at least 2 characters' });
      return;
    }
    if (isTrip && !startDate) {
      setErrors({ startDate: 'Pick the day your trip starts' });
      return;
    }
    setErrors({});
    // Trip, Work and the one-list kinds have nothing to choose in step 2.
    if (typeLists.fixed) create();
    else setStep(2);
  };

  if (step === 2) {
    return (
      <AuthLayout
        title={`What will ${name.trim()} manage?`}
        subtitle="Each one becomes a tab in Tasks. You can change this later in the group's settings."
        onBack={() => !loading && setStep(1)}
      >
        {typeLists.lists.map(({ key }) => {
          const meta = listMeta(key);
          const on = lists.includes(key);
          return (
            <TouchableOpacity
              key={key}
              style={[styles.listCard, on && styles.listCardOn]}
              activeOpacity={0.85}
              onPress={() => toggleList(key)}
              accessibilityRole="switch"
              accessibilityState={{ checked: on }}
              accessibilityLabel={meta.label}
            >
              <View style={[styles.listIcon, on && styles.listIconOn]}>
                <Ionicons name={meta.icon} size={20} color={on ? theme.accentGreen : theme.textMuted} />
              </View>
              <View style={styles.listBody}>
                <Text style={styles.listLabel}>{meta.label}</Text>
                <Text style={styles.listHint}>{meta.hint}</Text>
              </View>
              <View style={[styles.tick, on && styles.tickOn]}>
                {on ? <Ionicons name="checkmark" size={14} color="#04121C" /> : null}
              </View>
            </TouchableOpacity>
          );
        })}
        {errors.lists ? <Text style={styles.error}>{errors.lists}</Text> : null}

        <View style={styles.spacer} />
        <GradientButton title="Create group" onPress={create} loading={loading} style={styles.button} />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Create Group"
      subtitle="Set up your group details"
      onBack={navigation.canGoBack() ? navigation.goBack : undefined}
    >
      <TextField
        label="Group Name"
        value={name}
        onChangeText={setName}
        placeholder="e.g. Summer Trip 2026"
        error={errors.name}
      />

      <TextField
        label="Group Description (optional)"
        value={description}
        onChangeText={setDescription}
        placeholder="What is this group for?"
        multiline
      />

      <Text style={styles.label}>What kind of group is it?</Text>
      <View style={styles.grid}>
        {TYPE_CARDS.map((card) => {
          const meta = groupTypeMeta(card.value);
          const active = groupType === card.value;
          return (
            <TouchableOpacity
              key={card.value}
              style={[styles.typeCard, active && { borderColor: meta.color, backgroundColor: `${meta.color}14` }]}
              activeOpacity={0.85}
              onPress={() => pickType(card.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              accessibilityLabel={card.label}
            >
              <View style={[styles.typeIcon, { backgroundColor: `${meta.color}22` }]}>
                <Ionicons name={meta.icon} size={22} color={meta.color} />
              </View>
              <Text style={styles.typeLabel}>{card.label}</Text>
              <Text style={styles.typeHint} numberOfLines={1}>
                {card.hint}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
      <TouchableOpacity
        style={[styles.blankCard, groupType === 'other' && styles.blankCardOn]}
        activeOpacity={0.85}
        onPress={() => pickType('other')}
        accessibilityRole="radio"
        accessibilityState={{ selected: groupType === 'other' }}
        accessibilityLabel="Start blank"
      >
        <Ionicons name="add-circle-outline" size={22} color={theme.textMuted} />
        <View style={styles.listBody}>
          <Text style={styles.typeLabel}>Start blank</Text>
          <Text style={styles.typeHint}>One plain to-do list. Add more later.</Text>
        </View>
      </TouchableOpacity>

      {isTrip && (
        <>
          <DestinationFields value={destination} onChange={setDestination} />

          <DateField
            label="Start Date"
            value={startDate}
            onChange={setStartDate}
            minDate={new Date()}
            placeholder="When does the trip start?"
            error={errors.startDate}
          />

          <StepperField
            label="Total Days"
            value={totalDays}
            onChange={setTotalDays}
            min={1}
            max={90}
          />
        </>
      )}

      <View style={styles.spacer} />

      <GradientButton
        title={typeLists.fixed ? 'Create group' : 'Continue'}
        onPress={handleContinue}
        loading={loading}
        style={styles.button}
      />
    </AuthLayout>
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    spacer: { flex: 1, minHeight: spacing.xl },
    button: { marginBottom: spacing.md },
    label: { color: theme.textMuted, fontSize: 13, fontWeight: '600', marginBottom: spacing.sm },
    error: { color: theme.danger, fontSize: 12, marginTop: spacing.xs },

    grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
    typeCard: {
      width: '48.5%',
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
      borderRadius: radius.lg,
      padding: spacing.md,
      marginBottom: spacing.sm,
    },
    typeIcon: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: spacing.sm,
    },
    typeLabel: { color: theme.text, fontSize: 15, fontWeight: '800' },
    typeHint: { color: theme.textMuted, fontSize: 12, marginTop: 2 },
    blankCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      borderWidth: 1,
      borderColor: theme.border,
      borderStyle: 'dashed',
      borderRadius: radius.lg,
      padding: spacing.md,
      marginBottom: spacing.md,
    },
    blankCardOn: { borderColor: theme.accentGreen, borderStyle: 'solid', backgroundColor: `${theme.accentGreen}14` },

    listCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
      borderRadius: radius.lg,
      padding: spacing.md,
      marginBottom: spacing.sm,
    },
    listCardOn: { borderColor: theme.accentGreen, backgroundColor: `${theme.accentGreen}14` },
    listIcon: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.overlay,
    },
    listIconOn: { backgroundColor: `${theme.accentGreen}1F` },
    listBody: { flex: 1 },
    listLabel: { color: theme.text, fontSize: 15, fontWeight: '800' },
    listHint: { color: theme.textMuted, fontSize: 12, marginTop: 2 },
    tick: {
      width: 24,
      height: 24,
      borderRadius: 12,
      borderWidth: 1.5,
      borderColor: theme.textMuted,
      alignItems: 'center',
      justifyContent: 'center',
    },
    tickOn: { backgroundColor: theme.accentFill, borderColor: theme.accentFill },
  });

export default CreateGroupScreen;
