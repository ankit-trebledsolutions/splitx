import React, { useMemo, useState } from 'react';
import { View, Text, Image, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { radius, spacing, useStyles, useTheme } from '../theme';
import { formatDateTime } from '../utils/format';
import { openLink } from './LinkedText';

/**
 * What Tell Daizo wants to change in a trip's itinerary (draft kind
 * "itinerary"), shown before anything is saved:
 *   - `changes`: rows grouped by day (swap, add, remove, move, update)
 *   - `suggestions`: real places or events for open requests ("a late party
 *     on day 2", "any concert while we're there?"), each with an Add toggle
 * A draft with neither is Daizo asking something back ("Which market?"):
 * the reply is shown and the member answers with "Say it again".
 *
 * props: draft, saving, onApply({ changes, suggestionIds })
 */

const ACTION_ICON = {
  replace: 'swap-horizontal',
  add: 'add-circle-outline',
  remove: 'remove-circle-outline',
  move: 'time-outline',
  update: 'create-outline',
};

// "21:30" → "9:30 PM". Anything else is shown as the server sent it.
const clock = (value) => {
  const match = /^(\d{1,2}):(\d{2})/.exec(value ?? '');
  if (!match) return value || '';
  const h = Number(match[1]);
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${((h + 11) % 12) + 1}:${match[2]} ${suffix}`;
};

const dayLabel = (n) => (n ? `Day ${n}` : 'Trip');

const ItineraryDraftCard = ({ draft, saving, onApply }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const changes = Array.isArray(draft.changes) ? draft.changes : [];
  const suggestions = Array.isArray(draft.suggestions) ? draft.suggestions : [];
  const [picked, setPicked] = useState(() => new Set());

  // Changes in day order, so "Day 1" comes before "Day 3".
  const byDay = useMemo(() => {
    const map = new Map();
    changes.forEach((change) => {
      const key = change.dayNumber ?? change.after?.dayNumber ?? 0;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(change);
    });
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [changes]);

  const toggle = (id) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const asking = !changes.length && !suggestions.length;
  const canApply = changes.length > 0 || picked.size > 0;
  const applyLabel = saving
    ? 'Saving…'
    : suggestions.length && !changes.length
      ? picked.size
        ? `Add ${picked.size} to itinerary`
        : 'Pick one to add'
      : 'Apply changes';

  const row = (change, i) => {
    const before = change.before?.title;
    const after = change.after?.title;
    const time = clock(change.after?.time ?? change.before?.time);
    let body;
    if (change.action === 'replace') {
      body = (
        <Text style={styles.rowText}>
          <Text style={styles.struck}>{before}</Text>
          {'  →  '}
          <Text style={styles.strong}>{after}</Text>
        </Text>
      );
    } else if (change.action === 'remove') {
      body = <Text style={[styles.rowText, styles.struck]}>{before}</Text>;
    } else if (change.action === 'move') {
      const to = change.after?.dayNumber && change.after.dayNumber !== change.dayNumber ? `Day ${change.after.dayNumber}, ` : '';
      body = (
        <Text style={styles.rowText}>
          <Text style={styles.strong}>{after || before}</Text>
          {`  →  ${to}${time}`}
        </Text>
      );
    } else {
      body = <Text style={[styles.rowText, styles.strong]}>{after || before}</Text>;
    }
    const place = change.after?.place?.address;
    return (
      <View key={`${change.activityId ?? 'new'}-${i}`} style={styles.row}>
        <Ionicons
          name={ACTION_ICON[change.action] ?? 'ellipse-outline'}
          size={18}
          color={change.action === 'remove' ? theme.danger : theme.accentGreen}
          style={styles.rowIcon}
        />
        <View style={{ flex: 1 }}>
          {body}
          {(time && change.action !== 'move') || place ? (
            <Text style={styles.rowMeta} numberOfLines={1}>
              {[change.action !== 'move' ? time : null, place].filter(Boolean).join(' · ')}
            </Text>
          ) : null}
        </View>
      </View>
    );
  };

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <Ionicons name="map-outline" size={20} color={theme.accentGreen} />
        <Text style={styles.title}>{asking ? 'Daizo needs a bit more' : 'Itinerary changes'}</Text>
      </View>
      {draft.reply ? <Text style={styles.reply}>{draft.reply}</Text> : null}

      {byDay.map(([day, list]) => (
        <View key={String(day)} style={styles.day}>
          <Text style={styles.dayLabel}>{dayLabel(day)}</Text>
          {list.map(row)}
        </View>
      ))}

      {suggestions.map((s) => {
        const on = picked.has(s.id);
        return (
          <View key={s.id} style={[styles.suggestion, on && styles.suggestionOn]}>
            {s.imageUrl ? <Image source={{ uri: s.imageUrl }} style={styles.image} resizeMode="cover" /> : null}
            <View style={styles.suggestionBody}>
              <Text style={styles.suggestionTitle} numberOfLines={2}>{s.title}</Text>
              <Text style={styles.rowMeta} numberOfLines={2}>
                {[s.when ? formatDateTime(s.when) : s.dayNumber ? dayLabel(s.dayNumber) : null, s.place?.name]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              {s.why ? <Text style={styles.why}>{s.why}</Text> : null}
              <View style={styles.suggestionActions}>
                {s.url ? (
                  <TouchableOpacity onPress={() => openLink(s.url)} hitSlop={8}>
                    <Text style={styles.link}>See details</Text>
                  </TouchableOpacity>
                ) : (
                  <View />
                )}
                <TouchableOpacity
                  style={[styles.addBtn, on && styles.addBtnOn]}
                  onPress={() => toggle(s.id)}
                  activeOpacity={0.8}
                  accessibilityLabel={on ? `Remove ${s.title}` : `Add ${s.title}`}
                >
                  <Ionicons name={on ? 'checkmark' : 'add'} size={16} color={on ? '#04121C' : theme.text} />
                  <Text style={[styles.addText, on && styles.addTextOn]}>{on ? 'Added' : 'Add'}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        );
      })}

      {asking ? (
        <Text style={styles.hint}>Tap Say it again and answer.</Text>
      ) : (
        <TouchableOpacity
          style={{ marginTop: spacing.md, opacity: canApply ? 1 : 0.5 }}
          disabled={!canApply || Boolean(saving)}
          activeOpacity={0.85}
          onPress={() => onApply({ changes, suggestionIds: [...picked] })}
        >
          <LinearGradient colors={theme.gradient} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.apply}>
            <Ionicons name="checkmark" size={18} color="#04121C" />
            <Text style={styles.applyText}>{applyLabel}</Text>
          </LinearGradient>
        </TouchableOpacity>
      )}
    </View>
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    card: { backgroundColor: theme.card2, borderRadius: 18, padding: 14, marginTop: spacing.sm },
    head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    title: { color: theme.text, fontSize: 16.5, fontWeight: '800', flex: 1 },
    reply: { color: theme.textSoft, fontSize: 14, lineHeight: 20, marginTop: spacing.sm },
    day: { marginTop: spacing.md },
    dayLabel: { color: theme.textMuted, fontSize: 12, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase' },
    row: { flexDirection: 'row', alignItems: 'flex-start', marginTop: 8 },
    rowIcon: { marginTop: 1, marginRight: 10 },
    rowText: { color: theme.textSoft, fontSize: 14.5, lineHeight: 20 },
    strong: { color: theme.text, fontWeight: '700' },
    struck: { color: theme.textMuted, textDecorationLine: 'line-through' },
    rowMeta: { color: theme.textMuted, fontSize: 12.5, marginTop: 2 },
    suggestion: {
      marginTop: spacing.sm,
      borderRadius: radius.md,
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: 'transparent',
      overflow: 'hidden',
    },
    suggestionOn: { borderColor: theme.accentGreen },
    image: { width: '100%', height: 110 },
    suggestionBody: { padding: 12 },
    suggestionTitle: { color: theme.text, fontSize: 15, fontWeight: '800' },
    why: { color: theme.textSoft, fontSize: 13, lineHeight: 18, marginTop: 4 },
    suggestionActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 },
    link: { color: theme.accentGreen, fontSize: 13.5, fontWeight: '700' },
    addBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 14,
      height: 32,
      borderRadius: 16,
      backgroundColor: theme.card2,
    },
    addBtnOn: { backgroundColor: theme.accentGreen },
    addText: { color: theme.text, fontSize: 13.5, fontWeight: '700' },
    addTextOn: { color: '#04121C' },
    hint: { color: theme.textMuted, fontSize: 13, marginTop: spacing.md },
    apply: { height: 46, borderRadius: 23, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center' },
    applyText: { color: '#04121C', fontSize: 15, fontWeight: '800' },
  });

export default ItineraryDraftCard;
