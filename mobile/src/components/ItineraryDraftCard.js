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

// "2026-12-19" → "Fri 19 Dec". Dates are calendar days, so read them as local.
const shortDate = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '');
  if (!match) return '';
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
};

// Activities in time order; ones without a time go last.
const byTime = (list) =>
  [...(Array.isArray(list) ? list : [])].sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));

const TAG = { new: 'New', moved: 'Moved', changed: 'Changed' };

const ItineraryDraftCard = ({ draft, saving, onApply }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const changes = Array.isArray(draft.changes) ? draft.changes : [];
  const suggestions = Array.isArray(draft.suggestions) ? draft.suggestions : [];
  const [picked, setPicked] = useState(() => new Set());
  // New shape: the full days after the change (scope "days" or "trip").
  const planDays = useMemo(
    () => [...(Array.isArray(draft.days) ? draft.days : [])].sort((a, b) => (a.dayNumber ?? 0) - (b.dayNumber ?? 0)),
    [draft.days]
  );
  const removedDays = Array.isArray(draft.removedDays) ? draft.removedDays : [];
  const wholeTrip = draft.scope === 'trip';
  const addedDays = planDays.filter((d) => d.status === 'new');
  const onlyAdding = addedDays.length > 0 && addedDays.length === planDays.length && !removedDays.length;
  // A whole-trip plan starts folded: each day as a line of stops, tap for times.
  const [openDays, setOpenDays] = useState(() => new Set());
  const toggleDay = (n) =>
    setOpenDays((prev) => {
      const next = new Set(prev);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });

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

  const hasPlan = planDays.length > 0 || removedDays.length > 0;
  const asking = !changes.length && !suggestions.length && !hasPlan;
  const canApply = hasPlan || changes.length > 0 || picked.size > 0;
  const applyLabel = saving
    ? 'Saving…'
    : wholeTrip
      ? 'Replace itinerary'
      : onlyAdding
        ? addedDays.length === 1
          ? `Add day ${addedDays[0].dayNumber}`
          : `Add ${addedDays.length} days`
        : hasPlan
          ? 'Apply changes'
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

  const heading = wholeTrip
    ? `New ${draft.trip?.days ?? planDays.length} day plan`
    : onlyAdding
      ? addedDays.length === 1
        ? `New day ${addedDays[0].dayNumber}`
        : `${addedDays.length} new days`
      : 'Itinerary changes';
  const tripNote = wholeTrip
    ? 'Replaces every day. You can undo for 24 hours.'
    : draft.trip?.days && (addedDays.length || removedDays.length)
      ? `Trip becomes ${draft.trip.days} ${draft.trip.days === 1 ? 'day' : 'days'}.`
      : null;

  const activityRow = (a, i) => {
    const tag = TAG[a.status];
    const from = a.status === 'moved' && a.from
      ? `From ${[a.from.dayNumber ? `day ${a.from.dayNumber}` : null, a.from.time ? clock(a.from.time) : null].filter(Boolean).join(', ')}`
      : null;
    const where = a.place?.name && a.place.name !== a.title ? a.place.name : a.place?.address;
    return (
      <View key={`${a.activityId || 'new'}-${i}`}>
        {a.travelMins && i > 0 ? (
          <Text style={styles.travel}>{`${a.travelMins} min drive`}</Text>
        ) : null}
        <View style={styles.tRow}>
          <Text style={styles.tTime}>{clock(a.time)}</Text>
          <View style={{ flex: 1 }}>
            <Text style={styles.tTitle}>
              {a.title}
              {tag ? '  ' : ''}
              {tag ? <Text style={a.status === 'moved' ? styles.tagMoved : styles.tagNew}>{tag}</Text> : null}
            </Text>
            {from || where ? (
              <Text style={styles.rowMeta} numberOfLines={1}>
                {[from, where].filter(Boolean).join(' · ')}
              </Text>
            ) : null}
            {a.why ? <Text style={styles.why} numberOfLines={2}>{a.why}</Text> : null}
          </View>
        </View>
      </View>
    );
  };

  const planDay = (d) => {
    const activities = byTime(d.activities);
    const folded = wholeTrip && !openDays.has(d.dayNumber);
    const label = [dayLabel(d.dayNumber), shortDate(d.date), d.title].filter(Boolean).join(' · ');
    return (
      <View key={`day-${d.dayNumber}`} style={styles.day}>
        <TouchableOpacity
          disabled={!wholeTrip}
          onPress={() => toggleDay(d.dayNumber)}
          activeOpacity={0.7}
          style={styles.dayHead}
          accessibilityLabel={wholeTrip ? `${label}, ${folded ? 'show times' : 'hide times'}` : undefined}
        >
          <Text style={[styles.dayLabel, { flex: 1 }]} numberOfLines={1}>{label}</Text>
          {d.status === 'new' && !wholeTrip ? <Text style={styles.tagNew}>New day</Text> : null}
          {wholeTrip ? (
            <Ionicons name={folded ? 'chevron-down' : 'chevron-up'} size={16} color={theme.textMuted} />
          ) : null}
        </TouchableOpacity>
        {folded ? (
          <Text style={styles.foldedStops} numberOfLines={2}>
            {activities.map((a) => a.title).join('  ·  ')}
          </Text>
        ) : (
          activities.map(activityRow)
        )}
      </View>
    );
  };

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <Ionicons name="map-outline" size={20} color={theme.accentGreen} />
        <Text style={styles.title}>{asking ? 'Daizo needs a bit more' : heading}</Text>
      </View>
      {draft.reply ? <Text style={styles.reply}>{draft.reply}</Text> : null}
      {tripNote ? <Text style={styles.tripNote}>{tripNote}</Text> : null}

      {removedDays.map((n) => (
        <View key={`removed-${n}`} style={styles.row}>
          <Ionicons name="remove-circle-outline" size={18} color={theme.danger} style={styles.rowIcon} />
          <Text style={[styles.rowText, styles.struck]}>{`Day ${n} removed`}</Text>
        </View>
      ))}

      {planDays.map(planDay)}

      {!hasPlan && byDay.map(([day, list]) => (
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
    tripNote: { color: theme.textMuted, fontSize: 13, marginTop: 4 },
    dayHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    tRow: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border },
    tTime: { color: theme.textMuted, fontSize: 13, width: 74, paddingTop: 1 },
    tTitle: { color: theme.text, fontSize: 14.5, fontWeight: '700', lineHeight: 20 },
    tagNew: { color: theme.accentGreen, fontSize: 12, fontWeight: '800' },
    tagMoved: { color: theme.warning, fontSize: 12, fontWeight: '800' },
    travel: { color: theme.textMuted, fontSize: 12, paddingLeft: 74, paddingTop: 2 },
    foldedStops: { color: theme.textSoft, fontSize: 13.5, lineHeight: 19, marginTop: 4 },
    apply: { height: 46, borderRadius: 23, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center' },
    applyText: { color: '#04121C', fontSize: 15, fontWeight: '800' },
  });

export default ItineraryDraftCard;
