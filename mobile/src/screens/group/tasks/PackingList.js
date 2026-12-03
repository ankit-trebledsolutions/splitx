import React, { useMemo } from 'react';
import { View, Text, SectionList, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Avatar from '../../../components/Avatar';
import { PACKING_SECTIONS } from '../../../utils/taskLists';
import { radius, spacing, useStyles, useTheme } from '../../../theme';

const firstName = (user) => String(user?.name ?? '').trim().split(/\s+/)[0] || 'Someone';

/**
 * A trip's packing list. Shared things (one speaker for everybody) are
 * claimed with "I'll bring it" and then show who is bringing them; personal
 * things are a checklist everyone reads for themselves.
 */
const PackingList = ({ tasks, currentUserId, onToggle, onOpenTask, onClaim }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);

  const sections = useMemo(() => {
    const open = tasks.filter((task) => task.status !== 'done');
    const packed = tasks.filter((task) => task.status === 'done');
    const sectionOf = (task) => (task.section === 'shared' ? 'shared' : 'personal');
    const built = PACKING_SECTIONS.map((section) => ({
      key: section.key,
      title: section.label,
      data: open.filter((task) => sectionOf(task) === section.key),
    })).filter((section) => section.data.length);
    if (packed.length) built.push({ key: 'packed', title: 'Packed', data: packed });
    return built;
  }, [tasks]);

  const renderItem = ({ item }) => {
    const done = item.status === 'done';
    const shared = item.section === 'shared';
    const claimer = item.claimedBy;
    const mine = claimer && String(claimer._id ?? claimer) === String(currentUserId);
    return (
      <TouchableOpacity style={styles.row} activeOpacity={0.85} onPress={() => onOpenTask?.(item)}>
        <TouchableOpacity
          style={[styles.tick, done && styles.tickDone]}
          onPress={() => onToggle?.(item)}
          hitSlop={styles.hitSlop}
          activeOpacity={0.7}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: done }}
          accessibilityLabel={item.title}
        >
          {done ? <Ionicons name="checkmark" size={14} color="#04241A" /> : null}
        </TouchableOpacity>
        <View style={styles.body}>
          <Text style={[styles.title, done && styles.titleDone]} numberOfLines={1}>
            {item.title}
          </Text>
          {item.quantity ? <Text style={styles.meta}>{item.quantity}</Text> : null}
        </View>

        {shared && claimer ? (
          <TouchableOpacity
            style={styles.claimed}
            activeOpacity={mine ? 0.7 : 1}
            // Only your own claim can be given back with a tap.
            onPress={mine ? () => onClaim?.(item, false) : undefined}
            accessibilityLabel={mine ? 'You are bringing this. Tap to give it back' : `${firstName(claimer)} is bringing this`}
          >
            <Avatar name={claimer.name} size={22} solid />
            <Text style={styles.claimedText} numberOfLines={1}>
              {mine ? 'You' : firstName(claimer)}
            </Text>
            {mine ? <Ionicons name="close" size={12} color={theme.textMuted} /> : null}
          </TouchableOpacity>
        ) : null}
        {shared && !claimer && !done ? (
          <TouchableOpacity style={styles.claimButton} activeOpacity={0.8} onPress={() => onClaim?.(item, true)}>
            <Text style={styles.claimButtonText}>I&apos;ll bring it</Text>
          </TouchableOpacity>
        ) : null}
      </TouchableOpacity>
    );
  };

  return (
    <SectionList
      sections={sections}
      keyExtractor={(item) => item._id}
      renderItem={renderItem}
      stickySectionHeadersEnabled={false}
      contentContainerStyle={styles.list}
      showsVerticalScrollIndicator={false}
      renderSectionHeader={({ section }) => (
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>{section.title.toUpperCase()}</Text>
          <Text style={styles.sectionCount}>{section.data.length}</Text>
        </View>
      )}
      ListEmptyComponent={<Text style={styles.empty}>Nothing to pack yet. Tap + to add the first thing.</Text>}
    />
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    hitSlop: { top: 10, bottom: 10, left: 10, right: 10 },
    list: { paddingHorizontal: spacing.md, paddingBottom: 110 },
    empty: { color: theme.textMuted, fontSize: 13, textAlign: 'center', marginTop: spacing.xl },
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: spacing.lg,
      marginBottom: spacing.sm,
    },
    sectionTitle: { flex: 1, color: theme.textMuted, fontSize: 11, fontWeight: '800', letterSpacing: 0.9 },
    sectionCount: { color: theme.textMuted, fontSize: 11, fontWeight: '700' },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.lg,
      paddingVertical: spacing.sm + 4,
      paddingHorizontal: spacing.md,
      marginBottom: spacing.sm,
    },
    tick: {
      width: 24,
      height: 24,
      borderRadius: 8,
      borderWidth: 1.5,
      borderColor: theme.textMuted,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: spacing.md,
    },
    tickDone: { backgroundColor: theme.accentFill, borderColor: theme.accentFill },
    body: { flex: 1 },
    title: { color: theme.text, fontSize: 15, fontWeight: '600' },
    titleDone: { color: theme.textMuted, textDecorationLine: 'line-through' },
    meta: { color: theme.textMuted, fontSize: 11, marginTop: 2 },
    claimed: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      maxWidth: 130,
      backgroundColor: theme.overlay,
      borderRadius: 999,
      paddingVertical: 4,
      paddingLeft: 4,
      paddingRight: 10,
      marginLeft: spacing.sm,
    },
    claimedText: { color: theme.text, fontSize: 12, fontWeight: '700', flexShrink: 1 },
    claimButton: {
      borderWidth: 1,
      borderColor: theme.accentGreen,
      borderRadius: 999,
      paddingVertical: 6,
      paddingHorizontal: 12,
      marginLeft: spacing.sm,
    },
    claimButtonText: { color: theme.accentGreen, fontSize: 12, fontWeight: '800' },
  });

export default PackingList;
