import React from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import Avatar from '../../components/Avatar';
import useListFocus from '../../hooks/useListFocus';
import { radius, spacing, useStyles, useTheme } from '../../theme';
import { usd } from '../../utils/format';

// Each status tints its card: deep gradients on the dark theme, pastel ones
// on the light theme, so the card's text keeps the theme's own colours.
const statusOf = (theme) => ({
  pending: {
    label: 'PENDING',
    color: theme.warning,
    chipBg: 'rgba(245,179,66,0.14)',
    gradient: theme.isDark ? ['#221534', '#120D1E'] : ['#F4EEFF', '#EBE2FF'],
  },
  confirmed: {
    label: 'CONFIRMED',
    color: theme.accentGreen,
    chipBg: 'rgba(0,196,208,0.14)',
    gradient: theme.isDark ? ['#122642', '#0B1730'] : ['#EAF2FF', '#DDE9FF'],
  },
  cancelled: {
    label: 'CANCELLED',
    color: theme.danger,
    chipBg: 'rgba(248,113,113,0.14)',
    gradient: theme.isDark ? ['#2A1518', '#150D0E'] : ['#FFF0EE', '#FFE3DF'],
  },
});

const shortDate = (value) =>
  new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

const nightsBetween = (checkIn, checkOut) =>
  Math.max(1, Math.round((new Date(checkOut) - new Date(checkIn)) / 86400000));

// Booking cards with status gradients, per the Stays mockup. `focusId` is a
// stay a chat card asked to show: the list scrolls to it and marks it, then
// `onFocusDone` lets the parent forget the request.
// `onReview` opens the rating sheet: stays are added unrated, and stars and a
// review are given here afterwards. `header` is rendered above the list: the
// suggested hotels for the trip's destination.
const StaysTab = ({
  header = null,
  stays,
  loading,
  organiserId,
  onToggleStatus,
  onDelete,
  onReview,
  focusId,
  onFocusDone,
}) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const { highlightId, listProps } = useListFocus({
    // Waits for the list itself: nothing to scroll while it is loading.
    items: loading ? [] : stays,
    focusId,
    onDone: onFocusDone,
  });

  if (loading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={theme.accentGreen} />
      </View>
    );
  }

  const renderStay = ({ item }) => {
    const statuses = statusOf(theme);
    const status = statuses[item.status] ?? statuses.pending;
    const nights = nightsBetween(item.checkIn, item.checkOut);
    const total = nights * item.pricePerNight;
    const isOrganiser = item.bookedBy?._id === organiserId;

    return (
      <TouchableOpacity activeOpacity={0.9} onLongPress={() => onDelete?.(item)}>
        <LinearGradient
          colors={status.gradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.card, item._id === highlightId && styles.cardHighlighted]}
        >
          <View style={styles.topRow}>
            <View style={styles.emojiTile}>
              <Text style={styles.emoji}>{item.emoji || '🏨'}</Text>
            </View>
            <View style={styles.titleWrap}>
              <Text style={styles.name} numberOfLines={2}>
                {item.name}
              </Text>
            </View>
            <TouchableOpacity
              style={[styles.statusChip, { backgroundColor: status.chipBg }]}
              activeOpacity={0.8}
              onPress={() => onToggleStatus?.(item)}
            >
              <Text style={[styles.statusText, { color: status.color }]}>{status.label}</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.dateRow}>
            <View style={styles.dateBox}>
              <Text style={styles.dateLabel}>CHECK-IN</Text>
              <Text style={styles.dateValue}>{shortDate(item.checkIn)}</Text>
            </View>
            <View style={styles.dateBox}>
              <Text style={styles.dateLabel}>CHECK-OUT</Text>
              <Text style={styles.dateValue}>{shortDate(item.checkOut)}</Text>
            </View>
          </View>

          <View style={styles.priceRow}>
            <Text style={styles.priceMeta}>
              {nights} night{nights === 1 ? '' : 's'} · {item.guests} guest
              {item.guests === 1 ? '' : 's'}
            </Text>
            <View style={styles.priceWrap}>
              <Text style={styles.priceTotal}>{usd(total)}</Text>
              <Text style={styles.pricePer}> ({usd(item.pricePerNight)}/night)</Text>
            </View>
          </View>

          {item.amenities?.length ? (
            <View style={styles.amenities}>
              {item.amenities.map((amenity) => (
                <View key={amenity} style={styles.amenityChip}>
                  <Text style={styles.amenityText}>{amenity}</Text>
                </View>
              ))}
            </View>
          ) : null}

          <View style={styles.divider} />

          <View style={styles.bookerRow}>
            <Avatar name={item.bookedBy?.name} uri={item.bookedBy?.avatar} size={26} solid />
            <View style={styles.bookerBody}>
              <Text style={styles.bookerName} numberOfLines={1}>
                {item.bookedBy?.name ?? 'Unknown'}
              </Text>
              <Text style={styles.bookerMeta}>Booked · {shortDate(item.createdAt)}</Text>
            </View>
            {isOrganiser && (
              <View style={styles.organiserChip}>
                <Ionicons name="ribbon-outline" size={10} color={theme.textMuted} />
                <Text style={styles.organiserText}>Organiser</Text>
              </View>
            )}
          </View>

          {item.stars ? (
            <TouchableOpacity
              style={styles.reviewBox}
              activeOpacity={0.8}
              onPress={() => onReview?.(item)}
            >
              <View style={styles.reviewHead}>
                <Text style={styles.stars}>
                  {'★'.repeat(item.stars)}
                  <Text style={styles.starsOff}>{'★'.repeat(5 - item.stars)}</Text>
                </Text>
                {item.reviewedBy?.name ? (
                  <Text style={styles.reviewBy} numberOfLines={1}>
                    {item.reviewedBy.name}
                  </Text>
                ) : null}
                <Ionicons name="pencil" size={12} color={theme.textMuted} />
              </View>
              {item.review ? (
                <Text style={styles.reviewText} numberOfLines={4}>
                  {item.review}
                </Text>
              ) : null}
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={styles.rateButton}
              activeOpacity={0.8}
              onPress={() => onReview?.(item)}
            >
              <Ionicons name="star-outline" size={14} color="#F5B342" />
              <Text style={styles.rateText}>Rate & review</Text>
            </TouchableOpacity>
          )}

          {item.address ? (
            <View style={styles.addressRow}>
              <Ionicons name="location-outline" size={12} color={theme.textMuted} />
              <Text style={styles.addressText} numberOfLines={1}>
                {item.address}
              </Text>
            </View>
          ) : null}
        </LinearGradient>
      </TouchableOpacity>
    );
  };

  return (
    <FlatList
      {...listProps}
      data={stays}
      keyExtractor={(item) => item._id}
      renderItem={renderStay}
      extraData={highlightId}
      contentContainerStyle={styles.list}
      showsVerticalScrollIndicator={false}
      ListHeaderComponent={header}
      ListEmptyComponent={
        <Text style={styles.empty}>
          No stays yet — tap + to add where the group is staying.
        </Text>
      }
    />
  );
};

const makeStyles = (theme) => StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { paddingHorizontal: spacing.md, paddingTop: spacing.md, paddingBottom: 100 },
  empty: {
    color: theme.textMuted,
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
    marginTop: spacing.xl,
    paddingHorizontal: spacing.md,
  },

  card: {
    borderRadius: radius.lg + 4,
    borderWidth: 1,
    borderColor: theme.border,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  cardHighlighted: { borderColor: theme.accentGreen, borderWidth: 1.5 },
  topRow: { flexDirection: 'row', alignItems: 'center' },
  emojiTile: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: theme.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.sm + 2,
  },
  emoji: { fontSize: 21 },
  titleWrap: { flex: 1, marginRight: spacing.sm },
  name: { color: theme.text, fontSize: 15, fontWeight: '700' },
  statusChip: { borderRadius: 12, paddingHorizontal: spacing.sm + 2, paddingVertical: 4 },
  statusText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.6 },

  dateRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  dateBox: {
    flex: 1,
    backgroundColor: theme.overlayFaint,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.md,
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.md,
  },
  dateLabel: { color: theme.textMuted, fontSize: 9, fontWeight: '700', letterSpacing: 0.7 },
  dateValue: { color: theme.text, fontSize: 15, fontWeight: '700', marginTop: 3 },

  priceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.md,
  },
  priceMeta: { color: theme.textMuted, fontSize: 12 },
  priceWrap: { flexDirection: 'row', alignItems: 'baseline' },
  priceTotal: { color: theme.text, fontSize: 17, fontWeight: '800' },
  pricePer: { color: theme.textMuted, fontSize: 11 },

  amenities: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm - 2, marginTop: spacing.md },
  amenityChip: {
    backgroundColor: theme.overlay,
    borderRadius: 12,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 4,
  },
  amenityText: { color: theme.text, fontSize: 10, fontWeight: '600' },

  divider: { height: 1, backgroundColor: theme.overlay, marginVertical: spacing.md },

  bookerRow: { flexDirection: 'row', alignItems: 'center' },
  bookerBody: { flex: 1, marginLeft: spacing.sm },
  bookerName: { color: theme.text, fontSize: 12, fontWeight: '700' },
  bookerMeta: { color: theme.textMuted, fontSize: 10, marginTop: 1 },
  organiserChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 10,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  organiserText: { color: theme.textMuted, fontSize: 9, fontWeight: '700' },

  reviewBox: {
    marginTop: spacing.md,
    backgroundColor: theme.overlayFaint,
    borderRadius: radius.md,
    padding: spacing.sm + 2,
  },
  reviewHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  stars: { color: theme.warning, fontSize: 13, letterSpacing: 1.5 },
  starsOff: { color: theme.textDisabled },
  reviewBy: { flex: 1, color: theme.textMuted, fontSize: 11 },
  reviewText: { color: theme.text, fontSize: 12, lineHeight: 18, marginTop: spacing.xs },
  rateButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: spacing.md,
    borderWidth: 1,
    borderColor: 'rgba(245,179,66,0.35)',
    borderRadius: radius.md,
    paddingVertical: spacing.sm,
  },
  rateText: { color: theme.warning, fontSize: 12, fontWeight: '700' },

  addressRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: spacing.sm },
  addressText: { color: theme.textMuted, fontSize: 11, flex: 1 },
});

export default StaysTab;
