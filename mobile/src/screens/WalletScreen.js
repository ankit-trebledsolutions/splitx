import React, { useCallback, useRef, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import DarkScreen from '../components/DarkScreen';
import GradientButton from '../components/GradientButton';
import NetBalanceBg from '../assets/net-balance-bg.svg';
import useWallet from '../hooks/useWallet';
import { getWalletTransactions } from '../api/wallet.api';
import { MORE_CREDITS_SUBJECT, creditsLabel, isPaid, transactionLabel } from '../data/wallet';
import { formatDateTime } from '../utils/format';
import { radius, spacing, useStyles, useTheme } from '../theme';

const PAGE_SIZE = 20;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "1 Nov". The server renews free credits at the start of the month in UTC,
// so the date is read in UTC too: local time would say "31 Oct" west of it.
const renewDay = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
};

const formatNumber = (value) => (Number(value) || 0).toLocaleString();

// "+20" / "-5"
const signed = (amount) => `${amount > 0 ? '+' : amount < 0 ? '-' : ''}${formatNumber(Math.abs(amount))}`;

// The sides of the history, as GET /wallet/transactions names them, and what
// each says when it has no rows.
const FILTERS = [
  { key: 'all', label: 'All', empty: 'Nothing yet. Credits you get and use will show here.' },
  { key: 'in', label: 'Credited', direction: 'in', empty: 'No credits have been added yet.' },
  { key: 'out', label: 'Debited', direction: 'out', empty: 'No credits have been used yet.' },
];

// New rows can push older ones onto the next page while the list is open, so
// a page may repeat a row already shown.
const appendRows = (list, rows) => {
  const seen = new Set(list.map((row) => row.id));
  return [...list, ...rows.filter((row) => !seen.has(row.id))];
};

/**
 * The wallet, opened from the credits in Home's top row and from Profile: the
 * person's credits as one total, the two pots it is made of (this month's free
 * credits, used first, and their own, which never expire), everything ever
 * credited and debited, what the paid features cost today, and every change,
 * newest first, as one list or one side at a time.
 * Credits cannot be bought yet: getting more means asking the team.
 */
const WalletScreen = ({ navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  // Which side of the history is listed: a key of FILTERS.
  const [filter, setFilter] = useState('all');
  // The history a page at a time; null until the first page has come.
  const [rows, setRows] = useState(null);
  const [page, setPage] = useState(0);
  const [pages, setPages] = useState(0);
  // Everything that ever came in and went out; null until the first page has
  // come, and for good on a server from before totals.
  const [totals, setTotals] = useState(null);
  const [historyError, setHistoryError] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Bumped by every fresh first page, so an answer to an earlier question (a
  // later page, or the first page of the side shown before) is dropped.
  const listVersion = useRef(0);

  const direction = FILTERS.find((option) => option.key === filter)?.direction;

  const loadFirstPage = useCallback(async () => {
    listVersion.current += 1;
    const version = listVersion.current;
    try {
      const data = await getWalletTransactions({ page: 1, limit: PAGE_SIZE, direction });
      if (version !== listVersion.current) return;
      setRows(data.items);
      setPage(data.page);
      setPages(data.pages);
      setTotals(data.totals ?? null);
      setHistoryError(null);
    } catch (err) {
      if (version !== listVersion.current) return;
      setHistoryError(err);
      setRows((prev) => prev ?? []);
    }
  }, [direction]);

  // The other side is a different list: empty it until its first page comes
  // (the focus effect below asks for it, since loadFirstPage changes with it).
  const chooseFilter = (key) => {
    if (key === filter) return;
    listVersion.current += 1;
    setRows(null);
    setPage(0);
    setPages(0);
    setHistoryError(null);
    setFilter(key);
  };

  // Every change to the credits is also a new row at the top of the history.
  const { wallet, error, refresh } = useWallet({ onChange: loadFirstPage });

  useFocusEffect(
    useCallback(() => {
      loadFirstPage();
    }, [loadFirstPage])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([refresh(), loadFirstPage()]);
    setRefreshing(false);
  };

  const loadMore = async () => {
    if (loadingMore || !rows || page >= pages) return;
    const version = listVersion.current;
    setLoadingMore(true);
    try {
      const data = await getWalletTransactions({ page: page + 1, limit: PAGE_SIZE, direction });
      if (version !== listVersion.current) return;
      setRows((list) => appendRows(list, data.items));
      setPage(data.page);
      setPages(data.pages);
    } catch {
      // Scrolling to the end again asks again.
    } finally {
      setLoadingMore(false);
    }
  };

  const askForCredits = () => navigation.navigate('ContactUs', { subject: MORE_CREDITS_SUBJECT });

  const header = (
    <View style={styles.header}>
      <TouchableOpacity style={styles.headerButton} onPress={navigation.goBack} activeOpacity={0.7}>
        <Ionicons name="chevron-back" size={18} color={theme.text} />
      </TouchableOpacity>
      <Text style={styles.headerTitle}>Wallet</Text>
      <View style={styles.headerSpacer} />
    </View>
  );

  // Nothing to show without the wallet itself: still loading, or it failed.
  if (!wallet) {
    // A server from before wallets has no such route.
    const missing = error?.status === 404;
    return (
      <DarkScreen>
        {header}
        {error ? (
          <View style={styles.center}>
            <View style={styles.emptyIcon}>
              <Ionicons name="wallet-outline" size={26} color={theme.accentGreen} />
            </View>
            <Text style={styles.emptyTitle}>
              {missing ? 'Wallet is not ready yet' : 'Could not load your wallet'}
            </Text>
            <Text style={styles.emptyText}>
              {missing ? 'Credits arrive with the next Daizo update. Check back soon.' : error.message}
            </Text>
            {missing ? null : (
              <GradientButton
                title="Try again"
                onPress={() => {
                  refresh();
                  loadFirstPage();
                }}
                style={styles.emptyButton}
              />
            )}
          </View>
        ) : (
          <View style={styles.center}>
            <ActivityIndicator color={theme.accentGreen} />
          </View>
        )}
      </DarkScreen>
    );
  }

  const { prices = {} } = wallet;
  const renewsOn = renewDay(wallet.freeRenewsAt);
  const potsNote = [
    wallet.monthlyFree > 0
      ? `Free credits are used first and top up to ${formatNumber(wallet.monthlyFree)}${
          renewsOn ? ` on ${renewsOn}` : ' on the 1st of each month'
        }.`
      : null,
    'Your own credits never expire.',
  ]
    .filter(Boolean)
    .join(' ');

  const priceRows = [
    {
      key: 'ai',
      icon: 'sparkles',
      title: 'AI itinerary',
      detail: isPaid(prices.aiItinerary)
        ? 'A plan that fails is refunded automatically.'
        : 'Let AI plan your trip, day by day.',
      price: isPaid(prices.aiItinerary) ? `${creditsLabel(prices.aiItinerary)} per plan` : 'Free',
    },
    {
      key: 'call',
      icon: 'call',
      title: 'Group calls',
      detail: isPaid(prices.callBlock)
        ? 'Paid by whoever starts the call. Joining is free.'
        : 'Voice and video calls with your group.',
      price: isPaid(prices.callBlock)
        ? `${creditsLabel(prices.callBlock)} per ${prices.callBlockMinutes} min`
        : 'Free',
    },
    // These three show once the server prices them (an older server sends none).
    'tellDaizo' in prices && {
      key: 'tell',
      icon: 'mic',
      title: 'Tell Daizo',
      detail: 'One voice or typed command. Not understood is not charged.',
      price: isPaid(prices.tellDaizo) ? `${creditsLabel(prices.tellDaizo)} per command` : 'Free',
    },
    'billScan' in prices && {
      key: 'bill',
      icon: 'receipt',
      title: 'Bill scan',
      detail: 'Reads the amount and title from a bill photo.',
      price: isPaid(prices.billScan) ? `${creditsLabel(prices.billScan)} per scan` : 'Free',
    },
    'faceScan' in prices && {
      key: 'face',
      icon: 'scan',
      title: 'Face Scan',
      detail: 'Finds the photos you are in.',
      price: isPaid(prices.faceScan) ? `${creditsLabel(prices.faceScan)} per scan` : 'Free',
    },
  ].filter(Boolean);

  // The all-time totals keep their place while the first page is on its way,
  // so the rest does not jump when they come. A server from before totals
  // never sends them: no tiles, and no sides to pick from.
  const showTotals = totals !== null || rows === null;

  const listHeader = (
    <View>
      <View style={styles.balanceCard}>
        <NetBalanceBg
          width="100%"
          height="100%"
          preserveAspectRatio="xMidYMid slice"
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.balanceBody}>
          <Text style={styles.balanceLabel}>Your credits</Text>
          <Text style={styles.balanceValue}>{formatNumber(wallet.balance)}</Text>
        </View>
        <View style={styles.statRow}>
          <View style={styles.stat}>
            <View style={styles.statIcon}>
              <Ionicons name="calendar" size={15} color={theme.accentGreen} />
            </View>
            <View>
              <Text style={styles.statLabel}>FREE THIS MONTH</Text>
              <Text style={styles.statValue}>{formatNumber(wallet.free)}</Text>
            </View>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.stat}>
            <View style={styles.statIcon}>
              <Ionicons name="wallet" size={15} color={theme.accentGreen} />
            </View>
            <View>
              <Text style={styles.statLabel}>YOUR OWN</Text>
              <Text style={styles.statValue}>{formatNumber(wallet.paid)}</Text>
            </View>
          </View>
        </View>
      </View>
      <Text style={styles.note}>{potsNote}</Text>

      {showTotals ? (
        <>
          <Text style={styles.sectionLabel}>All time</Text>
          <View style={styles.totalRow}>
            <View style={[styles.card, styles.total]}>
              <View style={[styles.rowIcon, styles.totalIconIn]}>
                <Ionicons name="arrow-down" size={17} color={theme.success} />
              </View>
              <View style={styles.rowBody}>
                <Text style={styles.totalLabel}>CREDITED</Text>
                <Text style={[styles.totalValue, { color: theme.success }]} numberOfLines={1} adjustsFontSizeToFit>
                  {totals ? signed(totals.credited) : '–'}
                </Text>
              </View>
            </View>
            <View style={[styles.card, styles.total]}>
              <View style={[styles.rowIcon, styles.totalIconOut]}>
                <Ionicons name="arrow-up" size={17} color={theme.danger} />
              </View>
              <View style={styles.rowBody}>
                <Text style={styles.totalLabel}>DEBITED</Text>
                <Text style={[styles.totalValue, { color: theme.danger }]} numberOfLines={1} adjustsFontSizeToFit>
                  {totals ? signed(-totals.debited) : '–'}
                </Text>
              </View>
            </View>
          </View>
        </>
      ) : null}

      <Text style={styles.sectionLabel}>Prices</Text>
      <View style={styles.card}>
        {priceRows.map((row, index) => (
          <View key={row.key} style={[styles.cardRow, index > 0 && styles.cardDivider]}>
            <View style={styles.rowIcon}>
              <Ionicons name={row.icon} size={17} color={theme.accentGreen} />
            </View>
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>{row.title}</Text>
              <Text style={styles.rowDetail}>{row.detail}</Text>
            </View>
            <Text style={[styles.price, row.price === 'Free' && styles.priceFree]}>{row.price}</Text>
          </View>
        ))}
      </View>

      <TouchableOpacity style={[styles.card, styles.cardRow, styles.more]} activeOpacity={0.7} onPress={askForCredits}>
        <View style={styles.rowIcon}>
          <Ionicons name="chatbubbles" size={17} color={theme.accentGreen} />
        </View>
        <View style={styles.rowBody}>
          <Text style={styles.rowTitle}>Need more credits?</Text>
          <Text style={styles.rowDetail}>
            Credits can’t be bought in the app yet. Ask the Daizo team.
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
      </TouchableOpacity>

      <Text style={styles.sectionLabel}>History</Text>
      {totals ? (
        <View style={styles.chipRow}>
          {FILTERS.map((option) => {
            const active = filter === option.key;
            return (
              <TouchableOpacity
                key={option.key}
                style={[styles.chip, active && styles.chipActive]}
                activeOpacity={0.8}
                onPress={() => chooseFilter(option.key)}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{option.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}
      {historyError && rows?.length ? (
        <Text style={styles.historyError}>Could not refresh the history. Pull down to try again.</Text>
      ) : null}
    </View>
  );

  const renderRow = ({ item }) => {
    const label = transactionLabel(item);
    const meta = [label.detail, formatDateTime(item.createdAt)].filter(Boolean).join(' · ');
    return (
      <View style={styles.txRow}>
        <View style={styles.rowIcon}>
          <Ionicons name={label.icon} size={17} color={theme.accentGreen} />
        </View>
        <View style={styles.rowBody}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {label.title}
          </Text>
          <Text style={styles.rowDetail} numberOfLines={1}>
            {meta}
          </Text>
        </View>
        <View style={styles.txRight}>
          <Text style={[styles.txAmount, { color: item.amount < 0 ? theme.danger : theme.success }]}>
            {signed(item.amount)}
          </Text>
          <Text style={styles.txAfter}>Balance {formatNumber(item.balanceAfter)}</Text>
        </View>
      </View>
    );
  };

  return (
    <DarkScreen>
      {header}
      <FlatList
        data={rows ?? []}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderRow}
        ListHeaderComponent={listHeader}
        contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
        onEndReached={page < pages ? loadMore : undefined}
        onEndReachedThreshold={0.5}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={theme.accentGreen}
            colors={[theme.accentGreen]}
          />
        }
        ListFooterComponent={
          loadingMore || rows === null ? (
            <ActivityIndicator color={theme.accentGreen} style={styles.footer} />
          ) : null
        }
        ListEmptyComponent={
          rows === null ? null : (
            <Text style={styles.historyEmpty}>
              {historyError
                ? 'Could not load the history. Pull down to try again.'
                : FILTERS.find((option) => option.key === filter)?.empty}
            </Text>
          )
        }
      />
    </DarkScreen>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  // My Reports' header.
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  headerButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerSpacer: { width: 36 },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    color: theme.text,
    fontSize: 20,
    fontWeight: '800',
  },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.lg },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: 'rgba(0,196,208,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  emptyTitle: { color: theme.text, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  emptyText: {
    color: theme.textMuted,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    marginTop: spacing.xs,
  },
  emptyButton: { alignSelf: 'stretch', marginTop: spacing.lg },

  list: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.xl },

  // Home's Net Balance card.
  balanceCard: { borderRadius: radius.lg + 8, overflow: 'hidden' },
  balanceBody: {
    alignItems: 'center',
    paddingTop: spacing.lg + 4,
    paddingBottom: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  balanceLabel: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.4,
  },
  balanceValue: { color: '#FFFFFF', fontSize: 40, fontWeight: '800', marginTop: 4 },
  statRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  stat: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 2 },
  statIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#0B0E12',
    alignItems: 'center',
    justifyContent: 'center',
  },
  statLabel: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  statValue: { color: '#FFFFFF', fontSize: 17, fontWeight: '800', marginTop: 1 },
  statDivider: {
    width: 1,
    alignSelf: 'stretch',
    backgroundColor: 'rgba(255,255,255,0.35)',
    marginHorizontal: spacing.md,
  },
  note: {
    color: theme.textMuted,
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
    marginTop: spacing.sm + 2,
    paddingHorizontal: spacing.sm,
  },

  // Profile's section labels and settings cards.
  sectionLabel: {
    color: theme.textMuted,
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  card: {
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg,
    overflow: 'hidden',
  },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  cardDivider: { borderTopWidth: 1, borderTopColor: theme.border },
  more: { marginTop: spacing.sm + 2 },
  rowIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: 'rgba(0,196,208,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
  },
  rowBody: { flex: 1 },
  rowTitle: { color: theme.text, fontSize: 14, fontWeight: '600' },
  rowDetail: { color: theme.textMuted, fontSize: 11, lineHeight: 15, marginTop: 2 },
  price: { color: theme.text, fontSize: 13, fontWeight: '700', marginLeft: spacing.sm },
  priceFree: { color: theme.success },

  // Everything that ever came in and went out, side by side.
  totalRow: { flexDirection: 'row', gap: spacing.sm + 2 },
  total: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md - 2,
    paddingVertical: spacing.md - 2,
  },
  totalIconIn: { backgroundColor: theme.successTint, marginRight: spacing.sm + 2 },
  // A wash of red that reads on both the dark and the light card.
  totalIconOut: { backgroundColor: 'rgba(248,113,113,0.14)', marginRight: spacing.sm + 2 },
  totalLabel: { color: theme.textMuted, fontSize: 9, fontWeight: '700', letterSpacing: 0.8 },
  totalValue: { fontSize: 18, fontWeight: '800', marginTop: 1 },

  // Notifications' filter chips.
  chipRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md - 4 },
  chip: {
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 16,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm - 1,
  },
  chipActive: { backgroundColor: theme.accentFill, borderColor: theme.accentFill },
  chipText: { color: theme.textMuted, fontSize: 12, fontWeight: '600' },
  chipTextActive: { color: '#04121C', fontWeight: '800' },

  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md - 4,
    marginBottom: spacing.sm,
  },
  txRight: { alignItems: 'flex-end', marginLeft: spacing.sm },
  txAmount: { fontSize: 15, fontWeight: '800' },
  txAfter: { color: theme.textMuted, fontSize: 10, marginTop: 2 },

  historyError: { color: theme.danger, fontSize: 12, marginBottom: spacing.sm },
  historyEmpty: {
    color: theme.textMuted,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    marginTop: spacing.md,
  },
  footer: { marginVertical: spacing.md },
});

export default WalletScreen;
