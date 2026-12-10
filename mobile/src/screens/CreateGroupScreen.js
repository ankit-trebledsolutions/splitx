import React, { useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import SplashGlow from '../assets/splash-glow.svg';
import TextField from '../components/TextField';
import StepperField from '../components/StepperField';
import DateField from '../components/DateField';
import DestinationFields from '../components/DestinationFields';
import GradientButton from '../components/GradientButton';
import { tasksLook } from '../components/tasksUi';
import { createGroup } from '../api/groups.api';
import { createTask } from '../api/tasks.api';
import { groupTypeMeta } from '../utils/groupTypes';
import { listMeta, listsForType, starterTasks } from '../utils/taskLists';
import { spacing, useStyles, useTheme } from '../theme';
import AppAlert from '../components/AppAlert';

// The cards of "What is this group for?", two to a row.
const TYPE_CARDS = [
  { value: 'home', label: 'Home', hint: 'Groceries, chores, bills' },
  { value: 'trip', label: 'Trip', hint: 'Packing, bookings, plan' },
  { value: 'work', label: 'Work', hint: 'Projects, deadlines' },
  { value: 'event', label: 'Event', hint: 'Wedding, party, puja' },
  { value: 'family', label: 'Family', hint: 'Medicines, birthdays' },
  { value: 'couple', label: 'Couple', hint: 'To-dos, dates, savings' },
  { value: 'study', label: 'Study', hint: 'Assignments, exams' },
  { value: 'habits', label: 'Habits', hint: 'Gym, steps, streaks' },
];

// Kept for screens that list the kinds of group by name.
export const GROUP_TYPES = [...TYPE_CARDS, { value: 'other', label: 'Other' }].map(({ label, value }) => ({
  label,
  value,
}));

const typeLabel = (value) => TYPE_CARDS.find((card) => card.value === value)?.label ?? 'New';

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
          // One item that fails (a blip, or a server that refuses a field)
          // only loses that item; the rest of the list still gets added.
          continue;
        }
      }
    })
  );
};

/**
 * The frame every step shares: the glow, a round back button with the step's
 * name beside it, the big question, and one button pinned to the bottom.
 */
const Step = ({ header, title, subtitle, onBack, footer, children }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.screen}>
      <SplashGlow width="100%" height="100%" preserveAspectRatio="xMidYMid slice" style={StyleSheet.absoluteFill} />
      <StatusBar style={theme.statusBar} />
      <SafeAreaView style={styles.flex}>
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.header}>
            {onBack ? (
              <TouchableOpacity
                style={styles.back}
                onPress={onBack}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel="Back"
              >
                <Ionicons name="chevron-back" size={20} color={theme.text} />
              </TouchableOpacity>
            ) : null}
            <Text style={styles.headerTitle} numberOfLines={1}>
              {header}
            </Text>
          </View>
          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <Text style={styles.title}>{title}</Text>
            {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
            {children}
          </ScrollView>
          <View style={styles.footer}>{footer}</View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
};

const CreateGroupScreen = ({ navigation, route }) => {
  // "Plan a trip" buttons open this with { groupType: 'trip' } already picked,
  // and then the "What is this group for?" step is skipped: they said already.
  const presetType = route?.params?.groupType;
  const startType = presetType ?? 'home';
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  // 'type' (what is it for) -> 'details' (its name) -> 'lists' (what it manages)
  const [step, setStep] = useState(presetType ? 'details' : 'type');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [groupType, setGroupType] = useState(startType);
  const [lists, setLists] = useState(() => defaultLists(startType));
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

  const finishDetails = () => {
    if (name.trim().length < 2) {
      setErrors({ name: 'Group name must be at least 2 characters' });
      return;
    }
    if (isTrip && !startDate) {
      setErrors({ startDate: 'Pick the day your trip starts' });
      return;
    }
    setErrors({});
    // Trip, Work and the one-list kinds have nothing to choose in the last step.
    if (typeLists.fixed) create();
    else setStep('lists');
  };

  if (step === 'lists') {
    return (
      <Step
        header={`${typeLabel(groupType)} group`}
        title={`What will ${name.trim()} manage?`}
        subtitle="Each one becomes a tab in Tasks, with a starter list you can edit."
        onBack={() => !loading && setStep('details')}
        footer={<GradientButton pill title="Create group" onPress={create} loading={loading} />}
      >
        {typeLists.lists.map(({ key }) => {
          const meta = listMeta(key);
          const on = lists.includes(key);
          return (
            <TouchableOpacity
              key={key}
              style={styles.listCard}
              activeOpacity={0.85}
              onPress={() => toggleList(key)}
              accessibilityRole="switch"
              accessibilityState={{ checked: on }}
              accessibilityLabel={meta.setupLabel}
            >
              <View style={styles.listIcon}>
                <Ionicons name={meta.icon} size={20} color={theme.text} />
              </View>
              <View style={styles.listBody}>
                <Text style={styles.listLabel}>{meta.setupLabel}</Text>
                <Text style={styles.listHint}>{meta.hint}</Text>
              </View>
              <View style={[styles.switchTrack, on && styles.switchTrackOn]}>
                <View style={[styles.switchThumb, on && styles.switchThumbOn]} />
              </View>
            </TouchableOpacity>
          );
        })}
        {errors.lists ? <Text style={styles.error}>{errors.lists}</Text> : null}
      </Step>
    );
  }

  if (step === 'details') {
    return (
      <Step
        header={presetType === 'trip' && isTrip ? 'Plan a trip' : `${typeLabel(groupType)} group`}
        title={presetType === 'trip' && isTrip ? 'Name your trip' : 'What is it called?'}
        subtitle={isTrip ? 'A name, and when the trip starts.' : 'Give the group a name everyone will recognise.'}
        onBack={() => {
          if (loading) return;
          // Opened straight on this step: back is where they came from.
          if (presetType && navigation.canGoBack()) navigation.goBack();
          else setStep('type');
        }}
        footer={
          <GradientButton
            pill
            title={typeLists.fixed ? 'Create group' : 'Continue'}
            onPress={finishDetails}
            loading={loading}
          />
        }
      >
        <TextField
          label="Group Name"
          value={name}
          onChangeText={setName}
          placeholder={isTrip ? 'e.g. Goa Trip' : groupType === 'home' ? 'e.g. Flat 302' : 'e.g. Marketing Team'}
          error={errors.name}
        />

        <TextField
          label="Group Description (optional)"
          value={description}
          onChangeText={setDescription}
          placeholder="What is this group for?"
          multiline
        />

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

            <StepperField label="Total Days" value={totalDays} onChange={setTotalDays} min={1} max={90} />
          </>
        )}
      </Step>
    );
  }

  return (
    <Step
      header="New group"
      title="What is this group for?"
      subtitle="We set up the right lists for you. You can change it any time."
      onBack={navigation.canGoBack() ? navigation.goBack : undefined}
      footer={<GradientButton pill title="Continue" onPress={() => setStep('details')} />}
    >
      <View style={styles.grid}>
        {TYPE_CARDS.map((card) => {
          const active = groupType === card.value;
          return (
            <TouchableOpacity
              key={card.value}
              style={[styles.typeCard, active && styles.typeCardOn]}
              activeOpacity={0.85}
              onPress={() => pickType(card.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              accessibilityLabel={card.label}
            >
              <View style={[styles.typeIcon, { backgroundColor: `${groupTypeMeta(card.value).color}22` }]}>
                <Ionicons
                  name={groupTypeMeta(card.value).icon}
                  size={18}
                  color={theme.ink(groupTypeMeta(card.value).color)}
                />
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
        style={styles.blank}
        activeOpacity={0.7}
        onPress={() => {
          pickType('other');
          setStep('details');
        }}
        accessibilityRole="button"
        accessibilityLabel="Something else? Start blank"
      >
        <Text style={styles.blankText}>
          Something else? <Text style={styles.blankLink}>Start blank</Text>
        </Text>
      </TouchableOpacity>
    </Step>
  );
};

const makeStyles = (theme) => {
  const look = tasksLook(theme);
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: theme.background },
    flex: { flex: 1 },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.sm,
      minHeight: 52,
    },
    back: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: theme.overlay,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headerTitle: { flex: 1, color: theme.text, fontSize: 20, fontWeight: '800' },
    content: { flexGrow: 1, paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.lg },
    title: { color: theme.text, fontSize: 30, lineHeight: 36, fontWeight: '800', letterSpacing: -0.5 },
    subtitle: { color: theme.textMuted, fontSize: 16, lineHeight: 23, marginTop: 8, marginBottom: spacing.lg },
    footer: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.md },
    error: { color: theme.danger, fontSize: 12, marginTop: spacing.xs },

    grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
    typeCard: {
      width: '48.3%',
      borderWidth: 1.5,
      borderColor: look.cardBorder,
      backgroundColor: look.card,
      borderRadius: 20,
      paddingHorizontal: 14,
      paddingTop: 14,
      paddingBottom: 16,
      marginBottom: 12,
    },
    typeCardOn: { borderColor: look.greenBorder, backgroundColor: look.greenTint },
    typeIcon: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 10,
    },
    typeLabel: { color: theme.text, fontSize: 17, fontWeight: '800' },
    typeHint: { color: theme.textMuted, fontSize: 13, marginTop: 3 },
    blank: { alignSelf: 'center', paddingVertical: spacing.sm, marginTop: 4 },
    blankText: { color: theme.textMuted, fontSize: 15, fontWeight: '600' },
    blankLink: { color: look.green, fontWeight: '800' },

    listCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      borderWidth: 1,
      borderColor: look.cardBorder,
      backgroundColor: look.card,
      borderRadius: 20,
      paddingHorizontal: 16,
      paddingVertical: 14,
      marginBottom: 10,
    },
    listIcon: {
      width: 42,
      height: 42,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.overlay,
    },
    listEmoji: { fontSize: 19 },
    listBody: { flex: 1 },
    listLabel: { color: theme.text, fontSize: 16, fontWeight: '800' },
    listHint: { color: theme.textMuted, fontSize: 13, lineHeight: 19, marginTop: 3 },
    switchTrack: {
      width: 48,
      height: 28,
      borderRadius: 14,
      backgroundColor: theme.isDark ? '#2A3038' : '#CBD5E1',
      padding: 3,
    },
    switchTrackOn: { backgroundColor: look.greenFill },
    switchThumb: { width: 22, height: 22, borderRadius: 11, backgroundColor: '#FFFFFF' },
    switchThumbOn: { alignSelf: 'flex-end' },
  });
};

export default CreateGroupScreen;
