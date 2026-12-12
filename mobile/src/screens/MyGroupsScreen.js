import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  SectionList,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  StyleSheet,
  Animated,
  Modal,
  Pressable,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import DarkScreen, { TOP_ONLY } from '../components/DarkScreen';
import SearchField from '../components/SearchField';
import CollapsingHeader, { useCollapsingHeader } from '../components/CollapsingHeader';
import AiItineraryModal from '../components/AiItineraryModal';
import { fetchGroups } from '../api/groups.api';
import { fetchItineraryGeneration } from '../api/itinerary.api';
import { initials, usd } from '../utils/format';
import { radius, spacing, useStyles, useTheme } from '../theme';
import PasteInviteCard from '../components/PasteInviteCard';
import AppAlert from '../components/AppAlert';
import TripsScreen from './TripsScreen';
import { GROUP_TYPES_META, groupTypeMeta } from '../utils/groupTypes';
import { useTour } from '../tour/TourProvider';
import useTourTarget from '../tour/useTourTarget';
import { useAuth } from '../context/AuthContext';
import { isGroupAdmin } from '../utils/groupAdmins';

// The filter at the top right: whose groups to show. It works across every
// category tab (Trips, Home, Work...), so "Mine" can be combined with a type.
const OWNER_FILTERS = [
  { key: 'all', label: 'All groups', hint: 'Every group you are in', icon: 'apps-outline' },
  { key: 'created', label: 'Created by me', hint: 'Groups you started', icon: 'create-outline' },
  { key: 'admin', label: "I'm an admin", hint: 'Groups you can manage', icon: 'shield-checkmark-outline' },
];
const ownerIdOf = (group) => String(group?.createdBy?._id ?? group?.createdBy ?? '');

// Matches the "You Owe" tile on the Expenses tab.

// One net figure per group: what the user gets back (teal) or owes (orange)
// after everything in the group is netted out. The full split stays on the
// group's Expenses tab. A group with nothing outstanding says so. The server
// sends the balance with the group; until it does, the row keeps its arrow.
const GroupBalance = ({ balance }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  if (!balance) return <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />;
  const net = (balance.owedToYou ?? 0) - (balance.youOwe ?? 0);
  if (Math.abs(net) < 0.005) {
    return <Text style={styles.settled}>Settled up</Text>;
  }
  const gets = net > 0;
  return (
    <View style={styles.balance}>
      <Text style={[styles.balanceValue, { color: gets ? theme.accentGreen : theme.owe }]} numberOfLines={1}>
        {gets ? '+' : '\u2212'}
        {usd(Math.abs(net))}
      </Text>
      <Text style={styles.balanceLine}>{gets ? 'you get' : 'you owe'}</Text>
    </View>
  );
};

const MyGroupsScreen = ({ navigation, route }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const [groups, setGroups] = useState([]);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const { user } = useAuth();
  const myId = String(user?._id ?? user?.id ?? '');
  // 'all' | 'created' | 'admin', and whether its menu is open.
  const [owner, setOwner] = useState('all');
  const [ownerMenu, setOwnerMenu] = useState(false);
  const header = useCollapsingHeader();
  const [refreshing, setRefreshing] = useState(false);
  const [itineraryFor, setItineraryFor] = useState(null);
  // Which category tab is open: 'all' or a group type. Other screens can open
  // a tab directly with the `category` param (Home's "See all trips").
  const [category, setCategory] = useState(route.params?.category ?? 'all');
  useEffect(() => {
    if (route.params?.category) {
      setCategory(route.params.category);
      navigation.setParams({ category: undefined });
    }
  }, [route.params?.category, navigation]);

  // The + button is a stop on the welcome tour, which waits for it while
  // another screen covers this one.
  const isFocused = useIsFocused();
  const { notifyTap } = useTour();
  const fabRef = useTourTarget('groups-fab', { enabled: isFocused });

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      setGroups(await fetchGroups());
    } catch (err) {
      AppAlert.alert('Could not load groups', err.message);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );
  // The tabs swipe, so this page is drawn beside Home before it is opened:
  // fetch once quietly, so a finger pulling it in sees the groups, not "No
  // groups yet". An error waits for the tab itself (the load above).
  useEffect(() => {
    fetchGroups()
      .then((list) => {
        if (mounted.current) setGroups(list);
      })
      .catch(() => {});
  }, []);

  // Offer the AI itinerary once, right after a trip group is created. The
  // server is asked first, so nobody is offered a planner that then says it
  // isn't set up; anything but a clear yes skips the offer without a word.
  const { newGroupId, offerItinerary } = route.params ?? {};
  const offerCheckedFor = useRef(null);
  useEffect(() => {
    if (!offerItinerary || !newGroupId || offerCheckedFor.current === newGroupId) return;
    const group = groups.find((g) => g._id === newGroupId);
    if (!group) return;
    // `groups` reloads on every focus and re-runs this effect; ask only once.
    offerCheckedFor.current = newGroupId;
    fetchItineraryGeneration(newGroupId)
      .then(({ configured }) => configured === true)
      .catch(() => false)
      .then((available) => {
        if (!mounted.current) return;
        // The modal draws over any screen, so it only opens while this one is showing.
        if (available && navigation.isFocused()) setItineraryFor(group);
        else navigation.setParams({ offerItinerary: false });
      });
  }, [offerItinerary, newGroupId, groups, navigation]);

  const dismissItinerary = () => {
    setItineraryFor(null);
    navigation.setParams({ offerItinerary: false });
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  // Tabs: All, Trips (always, it has its own screen), then every other type
  // the person actually has groups in.
  const shown = useMemo(() => {
    if (owner === 'created') return groups.filter((g) => ownerIdOf(g) === myId);
    if (owner === 'admin') return groups.filter((g) => isGroupAdmin(g, myId));
    return groups;
  }, [groups, owner, myId]);

  // The Trips tab has its own screen; it shows only these trips while filtered.
  const tripIds = useMemo(
    () => (owner === 'all' ? null : shown.map((g) => String(g._id))),
    [owner, shown]
  );

  const tabs = useMemo(() => {
    const counts = {};
    for (const g of shown) {
      const key = groupTypeMeta(g.groupType).key;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return [
      { key: 'all', label: 'All', icon: 'apps', color: theme.accentGreen, count: shown.length },
      ...GROUP_TYPES_META.filter((t) => t.key === 'trip' || counts[t.key]).map((t) => ({
        ...t,
        count: counts[t.key] ?? 0,
      })),
    ];
  }, [shown, theme.accentGreen]);

  // "All" groups the groups under a heading per type; a type tab is one list.
  const sections = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matching = q ? shown.filter((g) => g.name.toLowerCase().includes(q)) : shown;
    if (category !== 'all') {
      const data = matching.filter((g) => groupTypeMeta(g.groupType).key === category);
      return data.length ? [{ key: category, data }] : [];
    }
    return GROUP_TYPES_META.map((t) => ({
      key: t.key,
      meta: t,
      data: matching.filter((g) => groupTypeMeta(g.groupType).key === t.key),
    })).filter((section) => section.data.length);
  }, [shown, query, category]);

  const renderGroup = ({ item }) => {
    const memberCount = item.members?.length ?? 0;
    const type = groupTypeMeta(item.groupType);
    const subtitle =
      item.description ||
      `${memberCount} member${memberCount === 1 ? '' : 's'}${
        item.totalDays ? ` · ${item.totalDays} days` : ''
      }`;

    return (
      <TouchableOpacity
        style={styles.card}
        activeOpacity={0.8}
        onPress={() =>
          navigation.navigate('GroupChat', {
            groupId: item._id,
            name: item.name,
            groupType: item.groupType,
          })
        }
      >
        <View style={[styles.avatar, { backgroundColor: `${type.color}26` }]}>
          <Text style={[styles.avatarText, { color: theme.ink(type.color) }]}>{initials(item.name)}</Text>
          <View style={[styles.typeBadge, { backgroundColor: type.color }]}>
            <Ionicons name={type.icon} size={10} color="#04121C" />
          </View>
        </View>

        <View style={styles.cardBody}>
          <Text style={styles.cardTitle} numberOfLines={1}>
            {item.name}
          </Text>
          <Text style={styles.cardSubtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>

        <GroupBalance balance={item.balance} />
      </TouchableOpacity>
    );
  };

  const toggleSearch = () => {
    if (searching) setQuery('');
    setSearching((open) => !open);
  };

  // Changing tab shows the title again: the new list starts at the top.
  const pickCategory = (key) => {
    header.reset();
    setCategory(key);
  };

  const titleBlock = (
    <View style={styles.titleBlock}>
      <Text style={styles.title}>My Groups</Text>
      {owner === 'all' ? (
        <Text style={styles.subtitle}>
          You have {groups.length} active group{groups.length === 1 ? '' : 's'} this month
        </Text>
      ) : (
        <View style={styles.filterLine}>
          <Text style={styles.subtitle}>
            {shown.length} group{shown.length === 1 ? '' : 's'} {owner === 'created' ? 'you created' : "you're an admin of"}
          </Text>
          <TouchableOpacity onPress={() => setOwner('all')} hitSlop={8} activeOpacity={0.7}>
            <Text style={styles.filterClear}>Show all</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );

  // Pinned under the top bar while the list scrolls: the search (when open) and the tabs.
  const stickyBlock = (
    <View style={styles.stickyBlock}>
      {searching && category !== 'trip' && (
        <SearchField
          value={query}
          onChangeText={setQuery}
          placeholder="Find a group..."
          autoFocus
          returnKeyType="search"
          style={styles.search}
        />
      )}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.tabs}
        contentContainerStyle={styles.tabsContent}
      >
        {tabs.map((tab) => {
          const active = category === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={[styles.tab, active && { backgroundColor: tab.color, borderColor: tab.color }]}
              activeOpacity={0.8}
              onPress={() => pickCategory(tab.key)}
            >
              <Ionicons name={tab.icon} size={14} color={active ? '#04121C' : theme.ink(tab.color)} />
              <Text style={[styles.tabText, active && styles.tabTextActive]}>{tab.label}</Text>
              <Text style={[styles.tabCount, active && styles.tabTextActive]}>{tab.count}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );

  return (
    <DarkScreen edges={TOP_ONLY}>
      {/* Top bar: back and search stay put. */}
      <View style={styles.headerRow}>
        {navigation.canGoBack() ? (
          <TouchableOpacity
            style={styles.circleButton}
            onPress={navigation.goBack}
            activeOpacity={0.7}
          >
            <Ionicons name="chevron-back" size={18} color={theme.text} />
          </TouchableOpacity>
        ) : (
          <View style={styles.circleButton} />
        )}
        <View style={styles.headerActions}>
          {category !== 'trip' && (
            <TouchableOpacity
              style={[styles.circleButton, searching && styles.circleButtonActive]}
              onPress={toggleSearch}
              activeOpacity={0.7}
              accessibilityLabel={searching ? 'Close search' : 'Search groups'}
            >
              <Ionicons name={searching ? 'close' : 'search'} size={17} color={theme.text} />
            </TouchableOpacity>
          )}
          {/* Same size and look as search; a small dot says a filter is on. */}
          <TouchableOpacity
            style={styles.circleButton}
            onPress={() => setOwnerMenu(true)}
            activeOpacity={0.7}
            accessibilityLabel={owner !== 'all' ? 'Filter groups, on' : 'Filter groups'}
          >
            <Ionicons name="options-outline" size={17} color={theme.text} />
            {owner !== 'all' && <View style={styles.filterDot} />}
          </TouchableOpacity>
        </View>
      </View>

      {/* The title scrolls away with the list; the tabs stay pinned. */}
      <View style={styles.panel}>
        {category === 'trip' ? (
          <TripsScreen
            navigation={navigation}
            embedded
            onlyIds={tripIds}
            onScroll={header.onScroll}
            padTop={header.padTop}
          />
        ) : (
        <Animated.SectionList
          sections={sections}
          keyExtractor={(item) => item._id}
          renderItem={renderGroup}
          stickySectionHeadersEnabled={false}
          onScroll={header.onScroll}
          scrollEventThrottle={16}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          renderSectionHeader={({ section }) =>
            section.meta ? (
              <View style={styles.sectionHeader}>
                <Ionicons name={section.meta.icon} size={14} color={theme.ink(section.meta.color)} />
                <Text style={styles.sectionTitle}>{section.meta.label}</Text>
                <Text style={styles.sectionCount}>{section.data.length}</Text>
              </View>
            ) : null
          }
          contentContainerStyle={[styles.list, { paddingTop: header.padTop }]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={theme.textMuted}
              progressViewOffset={header.padTop}
            />
          }
          ListEmptyComponent={
            groups.length ? (
              <View style={styles.empty}>
                <Text style={styles.emptyTitle}>No groups here</Text>
                <Text style={styles.emptyBody}>
                  {query.trim()
                    ? 'No group matches that name.'
                    : owner === 'created'
                      ? "You haven't created a group here yet."
                      : owner === 'admin'
                        ? "You're not an admin of any group here."
                        : 'Tap + to create one.'}
                </Text>
              </View>
            ) : (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>No groups yet</Text>
              <Text style={styles.emptyBody}>
                Create a group or join one with an invite link to start splitting expenses.
              </Text>
              <PasteInviteCard style={styles.emptyPaste} />
            </View>
            )
          }
        />
        )}
        <CollapsingHeader header={header} top={titleBlock} sticky={stickyBlock} background={theme.background} />
      </View>

      <TouchableOpacity
        ref={fabRef}
        style={styles.fab}
        activeOpacity={0.9}
        onPress={() => {
          notifyTap('groups-fab');
          navigation.navigate('GroupAction');
        }}
      >
        <LinearGradient
          colors={theme.gradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.fabInner}
        >
          <Ionicons name="add" size={28} color="#04121C" />
        </LinearGradient>
      </TouchableOpacity>

      <Modal visible={ownerMenu} transparent animationType="fade" onRequestClose={() => setOwnerMenu(false)}>
        <Pressable style={styles.menuBackdrop} onPress={() => setOwnerMenu(false)}>
          <View style={styles.menu}>
            <Text style={styles.menuTitle}>Show</Text>
            {OWNER_FILTERS.map((f, i) => {
              const on = owner === f.key;
              return (
                <TouchableOpacity
                  key={f.key}
                  style={[styles.menuRow, i > 0 && styles.menuRowLine]}
                  activeOpacity={0.7}
                  onPress={() => {
                    setOwnerMenu(false);
                    header.reset();
                    setOwner(f.key);
                  }}
                >
                  <View style={[styles.menuIcon, on && styles.menuIconOn]}>
                    <Ionicons name={f.icon} size={17} color={on ? '#04121C' : theme.accentGreen} />
                  </View>
                  <View style={styles.menuText}>
                    <Text style={styles.menuLabel}>{f.label}</Text>
                    <Text style={styles.menuHint}>{f.hint}</Text>
                  </View>
                  {on ? <Ionicons name="checkmark" size={18} color={theme.accentGreen} /> : null}
                </TouchableOpacity>
              );
            })}
          </View>
        </Pressable>
      </Modal>

      <AiItineraryModal
        visible={!!itineraryFor}
        groupName={itineraryFor?.name}
        onAccept={() => {
          const group = itineraryFor;
          dismissItinerary();
          navigation.navigate('AiItineraryPrefs', {
            groupId: group._id,
            groupName: group.name,
            from: 'groups',
          });
        }}
        onSkip={dismissItinerary}
      />
    </DarkScreen>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  emptyPaste: { marginTop: spacing.lg, alignSelf: 'stretch' },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  headerActions: { flexDirection: 'row', gap: spacing.sm },
  circleButtonActive: { borderColor: theme.accentGreen },
  filterDot: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: theme.accentGreen,
    borderWidth: 1.5,
    borderColor: theme.background,
  },
  filterLine: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
  filterClear: { color: theme.accentGreen, fontSize: 14, fontWeight: '700', marginTop: spacing.xs },
  menuBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'flex-end', paddingTop: 110, paddingHorizontal: spacing.lg },
  menu: {
    width: 270,
    backgroundColor: theme.raised,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: theme.border,
    paddingVertical: spacing.xs,
  },
  menuTitle: { color: theme.textMuted, fontSize: 11, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase', paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.xs },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm + 2 },
  menuRowLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
  menuIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.accentGreen}22` },
  menuIconOn: { backgroundColor: theme.accentGreen },
  menuText: { flex: 1 },
  menuLabel: { color: theme.text, fontSize: 15, fontWeight: '600' },
  menuHint: { color: theme.textMuted, fontSize: 12, marginTop: 1 },
  titleBlock: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xs },
  stickyBlock: { paddingHorizontal: spacing.lg },
  circleButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: theme.background,
    borderWidth: 1,
    borderColor: theme.border,
    alignItems: 'center',
    justifyContent: 'center',
  },

  title: { color: theme.text, fontSize: 30, fontWeight: '800', marginTop: spacing.xs },
  subtitle: { color: theme.textMuted, fontSize: 14, marginTop: spacing.xs },
  search: { marginTop: spacing.md },
  tabs: { marginTop: spacing.md, marginBottom: spacing.md, marginHorizontal: -spacing.lg, flexGrow: 0 },
  tabsContent: { paddingHorizontal: spacing.lg, gap: spacing.sm },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.background,
  },
  tabText: { color: theme.text, fontSize: 13, fontWeight: '700' },
  tabCount: { color: theme.textMuted, fontSize: 12, fontWeight: '700' },
  tabTextActive: { color: '#04121C' },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.xs,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
  },
  sectionTitle: { color: theme.text, fontSize: 13, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6 },
  sectionCount: { color: theme.textMuted, fontSize: 12, fontWeight: '700' },
  typeBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: theme.background,
  },

  panel: {
    flex: 1,
    backgroundColor: theme.background,
  },
  list: { paddingHorizontal: spacing.md, paddingBottom: 120 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.overlayFaint,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
  },
  avatarText: { color: '#04121C', fontSize: 15, fontWeight: '800' },
  cardBody: { flex: 1 },
  cardTitle: { color: theme.text, fontSize: 16, fontWeight: '700' },
  cardSubtitle: { color: theme.textMuted, fontSize: 12, marginTop: 2 },
  balance: { alignItems: 'flex-end', marginLeft: spacing.sm },
  balanceLine: { color: theme.textMuted, fontSize: 11, marginTop: 1 },
  balanceValue: { fontSize: 15, fontWeight: '800' },
  settled: { color: theme.textMuted, fontSize: 12, marginLeft: spacing.sm },
  empty: { alignItems: 'center', paddingVertical: spacing.xl * 2 },
  emptyTitle: { color: theme.text, fontSize: 17, fontWeight: '700' },
  emptyBody: {
    color: theme.textMuted,
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
    marginTop: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  fab: { position: 'absolute', right: spacing.lg, bottom: spacing.lg },
  fabInner: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default MyGroupsScreen;
