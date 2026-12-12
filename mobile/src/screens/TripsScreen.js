import React, { useCallback, useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  Animated,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from '@react-navigation/native';
import DarkScreen, { TOP_ONLY } from '../components/DarkScreen';
import GradientButton from '../components/GradientButton';
import { fetchTrips } from '../api/trips.api';
import { usd, formatDateRange } from '../utils/format';
import { tripFlag } from '../utils/tripFlag';
import { radius, spacing, useStyles, useTheme } from '../theme';

// Status colours; where one is text, theme.ink() deepens it on the light theme.
const STATUS = {
  ongoing: { label: 'Happening now', color: '#17E695' },
  upcoming: { label: 'Upcoming', color: '#4A8CFF' },
  unscheduled: { label: 'No dates yet', color: '#F5B342' },
  past: { label: 'Completed', color: '#8A97A6' },
};

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'ongoing', label: 'Now' },
  { key: 'past', label: 'Past' },
];

// "in 12 days" / "tomorrow" / "Day 2 of 5" / "Ended 3 Sep"
const timingLabel = (trip) => {
  if (trip.status === 'ongoing') return `Day ${trip.dayNumber} of ${trip.totalDays}`;
  if (trip.status === 'upcoming') {
    if (trip.daysUntil === 1) return 'Starts tomorrow';
    if (trip.daysUntil < 14) return `In ${trip.daysUntil} days`;
    const weeks = Math.round(trip.daysUntil / 7);
    return weeks < 9 ? `In ${weeks} weeks` : `In ${Math.round(trip.daysUntil / 30)} months`;
  }
  if (trip.status === 'past') return 'Completed';
  return 'Dates not set';
};

/**
 * How prepared an upcoming trip is, out of 100: a plan for the days, somewhere
 * to sleep, and the to-do list getting done. Drawn as the bar on its card.
 */
const readinessOf = (trip) => {
  const hasPlan = trip.counts.itineraryDays > 0;
  const hasStay = trip.counts.stays > 0;
  const taskRatio = trip.tasks.total ? trip.tasks.done / trip.tasks.total : 0;
  const score = Math.round((hasPlan ? 35 : 0) + (hasStay ? 25 : 0) + taskRatio * 40);
  return { score };
};

// The bar on a card means different things by status: how far through the trip
// you are, or how ready you are for it.
const progressOf = (trip) => {
  if (trip.status === 'ongoing') return { value: trip.dayNumber / trip.totalDays, color: STATUS.ongoing.color };
  if (trip.status === 'past') return { value: 1, color: STATUS.past.color };
  return { value: readinessOf(trip).score / 100, color: STATUS.upcoming.color };
};

const ProgressBar = ({ value, color, track }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <View style={[styles.track, { backgroundColor: track ?? theme.overlay }]}>
      <View style={[styles.fill, { width: `${Math.max(4, Math.min(100, value * 100))}%`, backgroundColor: color }]} />
    </View>
  );
};

// embedded: drawn inside the Groups tab under its own title, so no screen
// frame and no page header of its own.
const EmbeddedFrame = ({ children }) => <View style={{ flex: 1 }}>{children}</View>;

// onlyIds: the Groups filter ("Created by me", "I'm an admin") is on, so only
// these trips show. Null shows every trip.
const TripsScreen = ({ navigation, embedded = false, onlyIds = null, onScroll, padTop = 0 }) => {
  const Frame = embedded ? EmbeddedFrame : DarkScreen;
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const [data, setData] = useState(null);
  const [filter, setFilter] = useState('all');
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    try {
      setData(await fetchTrips());
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const allTrips = data?.trips ?? [];
  const trips = useMemo(() => {
    if (!onlyIds) return allTrips;
    const keep = new Set(onlyIds);
    return allTrips.filter((t) => keep.has(String(t._id)));
  }, [allTrips, onlyIds]);
  const stats = data?.stats;

  const counts = useMemo(() => {
    const out = { all: trips.length, upcoming: 0, ongoing: 0, past: 0 };
    for (const t of trips) if (out[t.status] !== undefined) out[t.status] += 1;
    return out;
  }, [trips]);

  const visible = useMemo(
    () => (filter === 'all' ? trips : trips.filter((t) => t.status === filter)),
    [trips, filter]
  );

  const openTrip = (trip, tab = 'chat') =>
    navigation.navigate('GroupChat', { groupId: trip._id, initialTab: tab });

  const planTrip = () => navigation.navigate('CreateGroup', { groupType: 'trip' });

  if (!data && !error) {
    return (
      <Frame edges={TOP_ONLY}>
        <View style={styles.center}>
          <ActivityIndicator color={theme.accentGreen} />
        </View>
      </Frame>
    );
  }

  const renderCard = (trip) => {
    const look = STATUS[trip.status];
    const bar = progressOf(trip);
    return (
      <TouchableOpacity key={trip._id} style={styles.card} activeOpacity={0.88} onPress={() => openTrip(trip)}>
        <View style={styles.cardTop}>
          <View style={styles.flagTile}>
            <Text style={styles.flag}>{tripFlag(trip.location, trip.destination?.countryCode)}</Text>
          </View>
          <View style={styles.cardBody}>
            <Text style={styles.cardName} numberOfLines={1}>
              {trip.name}
            </Text>
            <Text style={styles.cardMeta} numberOfLines={1}>
              {trip.startDate
                ? [formatDateRange(trip.startDate, trip.endDate), trip.location].filter(Boolean).join('  ·  ')
                : `${trip.totalDays}-day trip${trip.location ? `  ·  ${trip.location}` : ''}`}
            </Text>
          </View>
          <View style={[styles.pill, { backgroundColor: `${look.color}22` }]}>
            <Text style={[styles.pillText, { color: theme.ink(look.color) }]}>{timingLabel(trip).toUpperCase()}</Text>
          </View>
        </View>

        {trip.status !== 'unscheduled' && <ProgressBar value={bar.value} color={bar.color} />}

        <View style={styles.cardFooter}>
          <View style={styles.metaGroup}>
            <View style={styles.meta}>
              <Ionicons name="people-outline" size={13} color={theme.textMuted} />
              <Text style={styles.metaText}>{trip.members.length}</Text>
            </View>
            <View style={styles.meta}>
              <Ionicons name="map-outline" size={13} color={theme.textMuted} />
              <Text style={styles.metaText}>{trip.counts.itineraryDays}</Text>
            </View>
            <View style={styles.meta}>
              <Ionicons name="bed-outline" size={13} color={theme.textMuted} />
              <Text style={styles.metaText}>{trip.counts.stays}</Text>
            </View>
            <View style={styles.meta}>
              <Ionicons name="checkbox-outline" size={13} color={theme.textMuted} />
              <Text style={styles.metaText}>
                {trip.tasks.done}/{trip.tasks.total}
              </Text>
            </View>
            <View style={styles.meta}>
              <Ionicons name="images-outline" size={13} color={theme.textMuted} />
              <Text style={styles.metaText}>{trip.counts.photos}</Text>
            </View>
          </View>
          <View style={styles.cardSpend}>
            <Text style={styles.cardSpendValue}>{usd(trip.spend.yourShare)}</Text>
            <Text style={styles.cardSpendLabel}>your share</Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  // Just the trip cards under the filters: the big card for the next trip and
  // the four totals above them were dropped as too much for this list.
  const listed = visible;

  return (
    <Frame edges={TOP_ONLY}>
      <Animated.ScrollView
        contentContainerStyle={[styles.content, embedded && { paddingTop: padTop, paddingBottom: 120 }]}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={theme.accentGreen}
            progressViewOffset={padTop}
          />
        }
      >
        {!embedded && (
        <View style={styles.header}>
          <View style={styles.headerBody}>
            <Text style={styles.heading}>Trips</Text>
            <Text style={styles.subheading}>
              {trips.length
                ? stats.upcoming
                  ? `${stats.upcoming} adventure${stats.upcoming === 1 ? '' : 's'} on the horizon`
                  : 'Nothing planned yet. Where to next?'
                : 'Plan it together, split it fairly'}
            </Text>
          </View>
          <TouchableOpacity style={styles.addButton} activeOpacity={0.85} onPress={planTrip}>
            <Ionicons name="add" size={22} color="#04121C" />
          </TouchableOpacity>
        </View>
        )}

        {error && !trips.length ? (
          <View style={styles.empty}>
            <Ionicons name="cloud-offline-outline" size={30} color={theme.textMuted} />
            <Text style={styles.emptyTitle}>Could not load your trips</Text>
            <Text style={styles.emptyBody}>{error}</Text>
            <TouchableOpacity style={styles.retry} onPress={load} activeOpacity={0.85}>
              <Text style={styles.retryText}>Try again</Text>
            </TouchableOpacity>
          </View>
        ) : !trips.length && allTrips.length ? (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>No trips here</Text>
            <Text style={styles.emptyBody}>None of your trips match this filter.</Text>
          </View>
        ) : !trips.length ? (
          <View style={styles.empty}>
            <LinearGradient colors={theme.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.emptyIcon}>
              <Ionicons name="airplane" size={30} color="#04121C" />
            </LinearGradient>
            <Text style={styles.emptyTitle}>Your first trip starts here</Text>
            <Text style={styles.emptyBody}>
              Create a trip, invite your friends, and keep the itinerary, stays, tasks and every shared
              expense in one place.
            </Text>
            <GradientButton title="Plan a trip" onPress={planTrip} style={styles.emptyButton} />
          </View>
        ) : (
          <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filters}>
              {FILTERS.map((option) => {
                const active = filter === option.key;
                return (
                  <TouchableOpacity
                    key={option.key}
                    style={[styles.filter, active && styles.filterActive]}
                    activeOpacity={0.8}
                    onPress={() => setFilter(option.key)}
                  >
                    <Text style={[styles.filterText, active && styles.filterTextActive]}>{option.label}</Text>
                    <Text style={[styles.filterCount, active && styles.filterTextActive]}>
                      {counts[option.key]}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {listed.map(renderCard)}

            {!listed.length && (
              <Text style={styles.noneText}>
                {`No ${FILTERS.find((f) => f.key === filter).label.toLowerCase()} trips.`}
              </Text>
            )}
          </>
        )}
      </Animated.ScrollView>
    </Frame>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl + spacing.lg },

  header: { flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.md },
  headerBody: { flex: 1 },
  heading: { color: theme.text, fontSize: 30, fontWeight: '800' },
  subheading: { color: theme.textMuted, fontSize: 13, marginTop: 2 },
  addButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.accentFill,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // ---- hero: a deep gradient card in both themes, so its text and tints
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 20,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 4,
  },
  pillText: { fontSize: 9.5, fontWeight: '800', letterSpacing: 0.8 },


  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },






  // ---- filters
  filters: { marginTop: spacing.lg, marginBottom: spacing.sm + 4, flexGrow: 0 },
  filter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 18,
    paddingHorizontal: spacing.md - 2,
    paddingVertical: 7,
    marginRight: spacing.sm,
  },
  filterActive: { borderColor: theme.accentFill, backgroundColor: 'rgba(0,196,208,0.10)' },
  filterText: { color: theme.textMuted, fontSize: 13, fontWeight: '600' },
  filterCount: { color: theme.textMuted, fontSize: 11, fontWeight: '800' },
  filterTextActive: { color: theme.accentGreen },

  // ---- list cards
  card: {
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg + 4,
    padding: spacing.md,
    marginBottom: spacing.sm + 4,
    gap: spacing.sm + 4,
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 4 },
  flagTile: {
    width: 46,
    height: 46,
    borderRadius: 14,
    backgroundColor: theme.overlayFaint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flag: { fontSize: 23 },
  cardBody: { flex: 1 },
  cardName: { color: theme.text, fontSize: 16, fontWeight: '700' },
  cardMeta: { color: theme.textMuted, fontSize: 12, marginTop: 2 },
  cardFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  metaGroup: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 4 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  metaText: { color: theme.textMuted, fontSize: 12, fontWeight: '600' },
  cardSpend: { alignItems: 'flex-end' },
  cardSpendValue: { color: theme.text, fontSize: 14, fontWeight: '800' },
  cardSpendLabel: { color: theme.textMuted, fontSize: 10 },
  noneText: { color: theme.textMuted, fontSize: 13, textAlign: 'center', paddingVertical: spacing.lg },

  // ---- empty / error
  empty: { alignItems: 'center', paddingTop: spacing.xl * 2, paddingHorizontal: spacing.md },
  emptyIcon: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { color: theme.text, fontSize: 19, fontWeight: '800', marginTop: spacing.lg, textAlign: 'center' },
  emptyBody: {
    color: theme.textMuted,
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  emptyButton: { alignSelf: 'stretch', marginTop: spacing.lg },
  retry: {
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm + 2,
    marginTop: spacing.md,
  },
  retryText: { color: theme.text, fontSize: 13, fontWeight: '700' },
});

export default TripsScreen;
