import React, { useMemo } from 'react';
import { Text, SectionList, TouchableOpacity, StyleSheet } from 'react-native';
import { Chip, Initial, SectionLabel, TaskRow, firstNameOf, sameUser, tasksLook } from '../../../components/tasksUi';
import { PACKING_SECTIONS } from '../../../utils/taskLists';
import { useStyles, useTheme } from '../../../theme';

/**
 * One thing to pack. A shared thing (one speaker for everybody) asks "Who's
 * bringing it?" with an "I'll bring" chip, and once claimed shows who; your
 * own claim is given back with a tap on your initial.
 */
export const PackingRow = ({ item, currentUserId, onToggle, onOpenTask, onClaim, last }) => {
  const theme = useTheme();
  const look = tasksLook(theme);
  const done = item.status === 'done';
  const shared = item.section === 'shared';
  const claimer = item.claimedBy;
  const mine = sameUser(claimer, currentUserId);

  let subtitle = item.quantity || null;
  if (shared) {
    const who = claimer ? (mine ? 'You are bringing' : `${firstNameOf(claimer)} is bringing`) : done ? null : "Who's bringing it?";
    subtitle = [who, item.quantity].filter(Boolean).join(' · ') || null;
  }

  let right = null;
  if (shared && claimer) {
    right = mine ? (
      <TouchableOpacity
        onPress={() => onClaim?.(item, false)}
        hitSlop={HIT}
        activeOpacity={0.7}
        accessibilityLabel="You are bringing this. Tap to give it back"
      >
        <Initial user={claimer} size={28} />
      </TouchableOpacity>
    ) : (
      <Initial user={claimer} size={28} />
    );
  } else if (shared && !done) {
    right = <Chip label="I'll bring" color={look.green} tint={look.greenTint} onPress={() => onClaim?.(item, true)} />;
  }

  return (
    <TaskRow
      title={item.title}
      subtitle={subtitle}
      done={done}
      last={last}
      onToggle={() => onToggle?.(item)}
      onPress={() => onOpenTask?.(item)}
      right={right}
    />
  );
};

/**
 * A trip's packing list: shared things, then the personal checklist everyone
 * reads for themselves. A packed item stays in place, struck through.
 */
const PackingList = ({ tasks, currentUserId, onToggle, onOpenTask, onClaim }) => {
  const styles = useStyles(makeStyles);

  const sections = useMemo(() => {
    const sectionOf = (task) => (task.section === 'shared' ? 'shared' : 'personal');
    return PACKING_SECTIONS.map((section) => {
      const items = tasks.filter((task) => sectionOf(task) === section.key);
      const open = items.filter((task) => task.status !== 'done');
      return {
        key: section.key,
        title: section.label,
        left: open.length,
        data: [...open, ...items.filter((task) => task.status === 'done')],
      };
    }).filter((section) => section.data.length);
  }, [tasks]);

  return (
    <SectionList
      sections={sections}
      keyExtractor={(item) => item._id}
      renderItem={({ item, index, section }) => (
        <PackingRow
          item={item}
          currentUserId={currentUserId}
          onToggle={onToggle}
          onOpenTask={onOpenTask}
          onClaim={onClaim}
          last={index === section.data.length - 1}
        />
      )}
      stickySectionHeadersEnabled={false}
      contentContainerStyle={styles.list}
      showsVerticalScrollIndicator={false}
      renderSectionHeader={({ section }) => (
        <SectionLabel title={`Packing · ${section.title}`} right={section.left ? `${section.left} left` : 'All packed'} />
      )}
      ListEmptyComponent={<Text style={styles.empty}>Nothing to pack yet. Tap + Item to add the first thing.</Text>}
    />
  );
};

const HIT = { top: 10, bottom: 10, left: 10, right: 10 };

const makeStyles = (theme) =>
  StyleSheet.create({
    list: { paddingHorizontal: 20, paddingBottom: 110 },
    empty: { color: theme.textMuted, fontSize: 14, textAlign: 'center', marginTop: 32 },
  });

export default PackingList;
