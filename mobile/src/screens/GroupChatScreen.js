import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, StyleSheet, useWindowDimensions, Modal, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import useChatOnScreen from '../hooks/useChatOnScreen';
import AsyncStorage from '@react-native-async-storage/async-storage';
import DarkScreen, { TOP_ONLY } from '../components/DarkScreen';
import Avatar from '../components/Avatar';
import CallBanner from '../components/CallBanner';
import AiItineraryBanner, { aiRunningText } from '../components/AiItineraryBanner';
import AiWorkingView from '../components/AiWorkingView';
import SwipePager from '../components/SwipePager';
import NewTaskSheet from '../components/NewTaskSheet';
import { checkServerFeature } from '../api/app.api';
import TellDaizoSheet from '../components/TellDaizoSheet';
import TaskEditSheet from '../components/TaskEditSheet';
import TaskSavedModal from '../components/TaskSavedModal';
import NewItineraryDaySheet from '../components/NewItineraryDaySheet';
import ReminderSheet from '../components/ReminderSheet';
import NewAttractionSheet from '../components/NewAttractionSheet';
import NewStaySheet from '../components/NewStaySheet';
import PlaceSuggestions from '../components/PlaceSuggestions';
import PlaceSearch from '../components/PlaceSearch';
import SetDestinationSheet from '../components/SetDestinationSheet';
import PlaceDetailSheet from '../components/PlaceDetailSheet';
import ReviewStaySheet from '../components/ReviewStaySheet';
import ChatTab, { COMPOSER_HEIGHT, composerBottomPadding } from './group/ChatTab';
import ExpensesTab from './group/ExpensesTab';
import TasksTab from './group/TasksTab';
import RemindersTab from './group/RemindersTab';
import AlarmsOffBanner from '../components/AlarmsOffBanner';
import ItineraryTab from './group/ItineraryTab';
import GalleryTab from './group/GalleryTab';
import AttractionsTab from './group/AttractionsTab';
import StaysTab from './group/StaysTab';
import { useAuth } from '../context/AuthContext';
import { useActiveCall } from '../context/ActiveCallProvider';
import { useSocket } from '../context/SocketProvider';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import useKeyboardVisible from '../hooks/useKeyboardVisible';
import useAiItinerary from '../hooks/useAiItinerary';
import useSavedTotals from '../hooks/useSavedTotals';
import useReminderActions from '../hooks/useReminderActions';
import usePlaceSuggestions from '../hooks/usePlaceSuggestions';
import usePlaceSearch from '../hooks/usePlaceSearch';
import {
  fetchGroup,
  chatLockedFor,
  callsDisabledIn,
  CALLS_DISABLED_TEXT,
  fetchExpensePage,
  appendExpenses,
  setGroupDestination,
  recordPayment,
  setSimplifyDebts,
} from '../api/groups.api';
import { fetchMessages, sendMessage, sendAttachment, deleteMessage } from '../api/chat.api';
import { fetchTasks, createTask, updateTask } from '../api/tasks.api';
import { fetchReminders, createReminder, updateReminder } from '../api/reminders.api';
import { syncReminderAlarms } from '../utils/reminderAlarms';
import { afterTaskStatus, linkReminder } from '../utils/taskEffects';
import { ensureAlarmPermissions } from '../components/AlarmPermissionSheet';
import { addLabel, isQuietList, listLayout, listOf, tabsFor } from '../utils/taskLists';
import { AddPill } from '../components/tasksUi';
import { groupAdminIds, isGroupAdmin } from '../utils/groupAdmins';
import { fetchItinerary, createItineraryDay, updateItineraryActivity } from '../api/itinerary.api';
import { fetchPhotos, deletePhotos } from '../api/gallery.api';
import {
  fetchAttractions,
  createAttraction,
  toggleSaveAttraction,
  deleteAttraction,
} from '../api/attractions.api';
import { fetchStays, createStay, updateStay, deleteStay } from '../api/stays.api';
import { detectTask } from '../utils/taskDetect';
import { AI_ALERTS, replaceConfirmMessage } from '../constants/aiItineraryOptions';
import { radius, spacing, useStyles, useTheme } from '../theme';
import AppAlert from '../components/AppAlert';
import { usd } from '../utils/format';
import { useTour } from '../tour/TourProvider';
import useTourTarget, { measureView } from '../tour/useTourTarget';
import { CHAPTERS, extraTabsFor } from '../tour/steps';

const TABS = [
  { key: 'chat', label: 'Chat', icon: 'chatbubble-outline' },
  { key: 'expenses', label: 'Expenses', icon: 'cash-outline' },
  { key: 'tasks', label: 'Tasks', icon: 'checkbox-outline' },
  { key: 'reminders', label: 'Reminders', icon: 'alarm-outline' },
  { key: 'itinerary', label: 'Itinerary', icon: 'map-outline' },
  { key: 'gallery', label: 'Gallery', icon: 'images-outline' },
  { key: 'attractions', label: 'Attractions', icon: 'compass-outline' },
  { key: 'stays', label: 'Stays', icon: 'bed-outline' },
];

// Tabs that only a trip has. Every other kind of group (home, couple, event,
// other) never shows them. The server refuses the same writes with TRIP_ONLY.
const TRIP_ONLY_TABS = new Set(['itinerary', 'attractions']);
const TABS_WITHOUT_TRIP = TABS.filter((item) => !TRIP_ONLY_TABS.has(item.key));
// Stays are for trips and events only; the server refuses new ones elsewhere
// (STAYS_TRIP_EVENT_ONLY).
const STAY_GROUP_TYPES = new Set(['trip', 'event']);
const TABS_WITHOUT_STAYS = TABS_WITHOUT_TRIP.filter((item) => item.key !== 'stays');

// Which stay status a tap on the chip moves to next.
const NEXT_STAY_STATUS = { pending: 'confirmed', confirmed: 'cancelled', cancelled: 'pending' };

// Announce typing at most this often; hide a member's indicator after silence.
const TYPING_THROTTLE_MS = 3000;
const TYPING_HIDE_MS = 5000;

// One hour before the due time, or an hour from now if the task has no due
// date. It is only where the reminder sheet starts: the person confirms or
// changes the time there before anything is set.
const defaultRemindAt = (dueAt) => {
  const base = dueAt ? new Date(dueAt) : new Date(Date.now() + 2 * 60 * 60 * 1000);
  base.setHours(base.getHours() - 1);
  return (base.getTime() < Date.now() ? new Date(Date.now() + 60 * 60 * 1000) : base).toISOString();
};

// Messages per request: the first page on open, and each older page on scroll-up.
const MESSAGE_PAGE = 50;

// Per-group flag (key + "." + groupId): the member closed the "Let AI plan
// this trip" nudge, so it stays closed.
const AI_NUDGE_KEY = 'splix.aiNudgeDismissed';

// Day numbers are calendar positions, so deleting a day leaves a hole and the
// next "Add Day" fills the lowest one rather than extending the end.
const lowestFreeDayNumber = (days) => {
  const taken = new Set(days.map((d) => d.dayNumber));
  let next = 1;
  while (taken.has(next)) next += 1;
  return next;
};

// The calendar day "Day N" falls on, as a timestamp: counted from the trip's
// start date, else from the nearest earlier day that has a date, else today.
// Pinned to local noon so the ISO string can't land on the day before or
// after in another time zone (the same rule DateField follows).
const dateForDayNumber = (dayNumber, startDate, days) => {
  const noonAfter = (value, plusDays) => {
    const from = new Date(value);
    return new Date(from.getFullYear(), from.getMonth(), from.getDate() + plusDays, 12).getTime();
  };
  if (startDate) return noonAfter(startDate, dayNumber - 1);
  const earlier = days
    .filter((d) => d.date && d.dayNumber < dayNumber)
    .sort((a, b) => b.dayNumber - a.dayNumber)[0];
  if (earlier) return noonAfter(earlier.date, dayNumber - earlier.dayNumber);
  return noonAfter(Date.now(), 0);
};

const GroupChatScreen = ({ route, navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  // groupType is only a hint from the list the user came from, so the right
  // tabs are there on the first frame; the loaded group always has the last word.
  const { groupId, initialTab, aiJob, groupType: groupTypeHint } = route.params;
  const { user } = useAuth();
  const currentUserId = user?._id;
  const { join } = useActiveCall();
  const { socket, connected } = useSocket();

  // The tab showing. On a phone the tabs' pages also follow a sideways swipe
  // (SwipePager, further down).
  const [tab, setTab] = useState(initialTab ?? 'chat');
  const [group, setGroup] = useState(null);
  const [tellOpen, setTellOpen] = useState(false);
  // 'itinerary' when Tell Daizo was opened to change the trip plan.
  const [tellFocus, setTellFocus] = useState(null);
  // Once the server's smarter planner is live (add days, replan the whole
  // trip by voice), "Replan with AI" opens Tell Daizo instead of the form.
  const [voiceReplan, setVoiceReplan] = useState(false);
  useEffect(() => {
    let alive = true;
    checkServerFeature('itineraryPlanner').then((on) => alive && setVoiceReplan(on)).catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const [callMenuOpen, setCallMenuOpen] = useState(false);
  // The chat's emoji picker takes the keyboard's place, so the + button hides for it too.
  const [chatEmojiOpen, setChatEmojiOpen] = useState(false);

  // Guided tour: whether this screen is the one on top, the + button, and the
  // pieces of the tab strip it points at (see the tour effects further down).
  const isFocused = useIsFocused();
  // No push for a message that arrives while this chat is being read.
  useChatOnScreen(groupId, isFocused && tab === 'chat');
  const tour = useTour();
  const fabRef = useTourTarget('group-fab', { enabled: isFocused });
  const stripFrameRef = useRef(null);
  const stripRef = useRef(null);
  const stripViewport = useRef(0);
  const stripContent = useRef(0);
  const chipRefs = useRef({});
  const chipLayouts = useRef({});
  const [messages, setMessages] = useState([]);
  // The Expenses tab is read a page at a time; the tiles' sums come with the
  // first page, so they cover every expense, not just those loaded so far.
  const [expenses, setExpenses] = useState([]);
  const [expenseTotals, setExpenseTotals] = useState(null);
  // Total Spent / You Owe / Owed You from last time, shown at once while the
  // Expenses tab loads.
  const [savedExpenseTotals, saveExpenseTotals] = useSavedTotals(groupId ? `group.${groupId}` : null);
  const [expensesHasMore, setExpensesHasMore] = useState(false);
  const [loadingMoreExpenses, setLoadingMoreExpenses] = useState(false);
  const [recordingPayment, setRecordingPayment] = useState(false);
  const [refreshingExpenses, setRefreshingExpenses] = useState(false);
  const fetchingMoreExpenses = useRef(false);
  const [tasks, setTasks] = useState([]);
  const [reminders, setReminders] = useState([]);
  const [itineraryDays, setItineraryDays] = useState([]);
  const [photos, setPhotos] = useState([]);
  const [attractions, setAttractions] = useState([]);
  const [stays, setStays] = useState([]);
  const [loading, setLoading] = useState(true);
  // Which tabs have their first answer (see loadAll).
  const [ready, setReady] = useState({});
  // The chat has its own flag so it appears as soon as messages land, without
  // waiting for the other tabs' data.
  const [messagesLoading, setMessagesLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // My attachments still uploading. Kept apart from `messages` so their
  // phone-clock timestamps never feed paging or the reconnect catch-up.
  const [pendingUploads, setPendingUploads] = useState([]);
  const feed = useMemo(
    () => (pendingUploads.length ? [...messages, ...pendingUploads] : messages),
    [messages, pendingUploads]
  );
  const hasOlder = useRef(true);
  const fetchingOlder = useRef(false);
  const insets = useSafeAreaInsets();
  // Wide window (an unfolded iPhone Duo): the other tabs on the left (Expenses
  // first, the rest a scroll away), chat on the right, side by side.
  const { width: windowWidth } = useWindowDimensions();
  const wide = windowWidth >= 600;
  const keyboardVisible = useKeyboardVisible();

  const [taskSheetOpen, setTaskSheetOpen] = useState(false);
  // The task tapped: it opens in the same sheet as "+ Task", filled in.
  const [editingTask, setEditingTask] = useState(null);
  // The list showing on the Tasks tab: the + button adds to it.
  const [taskList, setTaskList] = useState(null);
  const [daySheetOpen, setDaySheetOpen] = useState(false);
  const [attractionSheetOpen, setAttractionSheetOpen] = useState(false);
  const [staySheetOpen, setStaySheetOpen] = useState(false);
  // A suggested place the add sheet opens filled in with (null: from scratch).
  const [stayPrefill, setStayPrefill] = useState(null);
  const [attractionPrefill, setAttractionPrefill] = useState(null);
  const [destinationSheetOpen, setDestinationSheetOpen] = useState(false);
  // The suggestion whose details are open: { type: 'stay' | 'attraction', item }.
  const [placeDetail, setPlaceDetail] = useState(null);
  // The stay whose rating sheet is open.
  const [reviewingStay, setReviewingStay] = useState(null);
  const [suggestion, setSuggestion] = useState(null);
  const [sheetSeed, setSheetSeed] = useState(null);
  const [savedTask, setSavedTask] = useState(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  // A stay, attraction or gallery item a chat card asked to show: { tab, id }.
  // The tab scrolls to it or opens it, then clears this.
  const [focus, setFocus] = useState(null);
  const clearFocus = useCallback(() => setFocus(null), []);
  // The card tap still fetching its item ({ tab }); leaving that tab, or
  // tapping another card, cancels it so it can't open anything later.
  const pendingCard = useRef(null);
  // Bumped once an AI plan has landed, to remount the Itinerary tab: it picks
  // the day to open when it mounts, and after a replan that day is gone.
  const [itineraryKey, setItineraryKey] = useState(0);
  // Hidden until storage answers, so a nudge closed earlier never flashes back.
  const [aiNudgeDismissed, setAiNudgeDismissed] = useState(true);

  // Suggestions the user already acted on or dismissed, so they stay gone.
  const handledSuggestions = useRef(new Set());

  // Other members currently typing (userId -> name); timers auto-hide them.
  const [typingUsers, setTypingUsers] = useState({});
  const typingTimers = useRef({});
  const lastTypingSent = useRef(0);
  // Latest message time, for reconnect catch-up.
  const latestMessageAt = useRef(null);
  // An AI plan can finish after this screen has closed; its late refetch must
  // not write into a screen that is gone.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The itinerary is fetched by loadAll and, on the server's word, on its own.
  // Each fetch takes a number when it starts, and its answer is dropped once a
  // later fetch has answered, so a slow loadAll can't put an empty list back
  // over a plan that AI finished in the meantime.
  const itineraryFetch = useRef({ started: 0, shown: 0 });
  const showItinerary = useCallback((ticket, days) => {
    if (!mounted.current || ticket < itineraryFetch.current.shown) return;
    itineraryFetch.current.shown = ticket;
    setItineraryDays(days);
  }, []);

  // Ticket per list: only the latest fetch of each is shown (see refreshList).
  const listFetch = useRef({});

  // A first page replaces the list (and drops any next page still on its way).
  const showExpensePage = useCallback((page) => {
    listFetch.current.expenses = (listFetch.current.expenses ?? 0) + 1;
    setExpenses(page.expenses);
    setExpenseTotals(page.totals);
    if (page.totals) {
      const { spent, youOwe, owedYou } = page.totals;
      saveExpenseTotals({ spent, youOwe, owedYou });
    }
    setExpensesHasMore(page.hasMore);
  }, [saveExpenseTotals]);

  const loadAll = useCallback(async () => {
    itineraryFetch.current.started += 1;
    const itineraryTicket = itineraryFetch.current.started;
    // Each part shows as soon as its own answer arrives, instead of every tab
    // waiting for the slowest of nine requests (the header and chat used to
    // sit on a spinner until photos, stays and the rest were all back).
    const piece = (key, request, show) =>
      request
        .then((data) => {
          if (mounted.current) show(data);
        })
        .catch(() => {
          // That tab stays empty; pulling to refresh or reopening retries.
        })
        .finally(() => {
          if (mounted.current) setReady((now) => (now[key] ? now : { ...now, [key]: true }));
        });
    const rest = Promise.all([
      fetchMessages(groupId, { limit: MESSAGE_PAGE })
        .then((page) => {
          hasOlder.current = page.length >= MESSAGE_PAGE;
          if (mounted.current) setMessages(page);
        })
        .catch(() => {})
        .finally(() => {
          if (mounted.current) setMessagesLoading(false);
        }),
      piece('expenses', fetchExpensePage(groupId), showExpensePage),
      piece('tasks', fetchTasks(groupId), setTasks),
      piece('reminders', fetchReminders(groupId), setReminders),
      piece('itinerary', fetchItinerary(groupId), (days) => showItinerary(itineraryTicket, days)),
      piece('photos', fetchPhotos(groupId), setPhotos),
      piece('attractions', fetchAttractions(groupId), setAttractions),
      piece('stays', fetchStays(groupId), setStays),
    ]);
    try {
      const groupData = await fetchGroup(groupId);
      if (mounted.current) setGroup(groupData);
    } catch (err) {
      AppAlert.alert('Could not load group', err.message);
    } finally {
      if (mounted.current) setLoading(false);
    }
    await rest;
  }, [groupId, showItinerary, showExpensePage]);

  // Scrolling to the end of the Expenses tab pulls in the next page.
  const loadMoreExpenses = useCallback(async () => {
    if (fetchingMoreExpenses.current || !expensesHasMore) return;
    fetchingMoreExpenses.current = true;
    setLoadingMoreExpenses(true);
    const ticket = listFetch.current.expenses;
    try {
      const page = await fetchExpensePage(groupId, { offset: expenses.length });
      if (!mounted.current || listFetch.current.expenses !== ticket) return;
      setExpenses((list) => appendExpenses(list, page.expenses));
      setExpensesHasMore(page.hasMore);
    } catch {
      // Scrolling to the end again retries.
    } finally {
      fetchingMoreExpenses.current = false;
      if (mounted.current) setLoadingMoreExpenses(false);
    }
  }, [groupId, expenses.length, expensesHasMore]);

  // Scrolling up to the oldest loaded message pulls in the page before it.
  const loadOlderMessages = useCallback(async () => {
    if (fetchingOlder.current || !hasOlder.current || !messages.length) return;
    fetchingOlder.current = true;
    setLoadingOlder(true);
    try {
      const older = await fetchMessages(groupId, {
        before: messages[0].createdAt,
        limit: MESSAGE_PAGE,
      });
      hasOlder.current = older.length >= MESSAGE_PAGE;
      setMessages((prev) => {
        const known = new Set(prev.map((m) => m._id));
        return [...older.filter((m) => !known.has(m._id)), ...prev];
      });
    } catch {
      // Scrolling up again retries.
    } finally {
      fetchingOlder.current = false;
      setLoadingOlder(false);
    }
  }, [groupId, messages]);

  // A message that changed in this chat (a reaction given here): the
  // server's copy replaces ours.
  const replaceMessage = useCallback((changed) => {
    if (!changed?._id) return;
    setMessages((prev) => prev.map((m) => (m._id === changed._id ? changed : m)));
  }, []);

  // After "delete for everyone", mine or someone else's: swap in the emptied
  // placeholder, and mark any reply that quotes the message the same way.
  const applyDeleted = useCallback((deleted) => {
    if (!deleted?._id) return;
    setMessages((prev) =>
      prev.map((m) => {
        if (m._id === deleted._id) return deleted;
        if (m.replyTo?._id === deleted._id) {
          return { ...m, replyTo: { ...m.replyTo, text: '', deletedAt: deleted.deletedAt } };
        }
        return m;
      })
    );
  }, []);

  // The other tabs' lists change under this screen too: a card arriving in the
  // chat says which one (see the socket effect). Only the latest fetch of each
  // list is shown, so two quick changes can't land in the wrong order.
  const refreshList = useCallback(
    async (key, fetcher, setter) => {
      const ticket = (listFetch.current[key] ?? 0) + 1;
      listFetch.current[key] = ticket;
      try {
        const data = await fetcher(groupId);
        if (mounted.current && listFetch.current[key] === ticket) setter(data);
        return data;
      } catch {
        // The next focus reloads it.
        return null;
      }
    },
    [groupId]
  );

  // Photos sent in the chat are listed in the gallery too, so that tab is
  // refreshed whenever one goes out or comes in.
  const refreshPhotos = useCallback(
    () => refreshList('gallery', fetchPhotos, setPhotos),
    [refreshList]
  );

  // Reminders are set, moved and deleted by other members too; the server says
  // when this list is out of date.
  const refreshReminders = useCallback(async () => {
    try {
      setReminders(await fetchReminders(groupId));
    } catch {
      // The next focus reloads it.
    }
  }, [groupId]);

  // Which list a chat card is about.
  const refreshForCard = useCallback(
    (type) => {
      if (type === 'image' || type === 'gallery') refreshPhotos();
      else if (type === 'task' || type === 'task_done') refreshList('tasks', fetchTasks, setTasks);
      else if (type === 'expense') refreshList('expenses', fetchExpensePage, showExpensePage);
      else if (type === 'stay') refreshList('stays', fetchStays, setStays);
      else if (type === 'attraction') refreshList('attractions', fetchAttractions, setAttractions);
    },
    [refreshPhotos, refreshList]
  );

  // The itinerary changes under this screen: AI writes it in the background
  // and other members edit it, so the server says when to fetch it again.
  const refreshItinerary = useCallback(async () => {
    itineraryFetch.current.started += 1;
    const ticket = itineraryFetch.current.started;
    try {
      showItinerary(ticket, await fetchItinerary(groupId));
    } catch {
      // The next focus reloads it.
    }
  }, [groupId, showItinerary]);

  // The key is bumped strictly after the new days are in, so the remounted
  // tab opens on Day 1 of the new plan.
  const handleAiDone = useCallback(async () => {
    await refreshItinerary();
    if (mounted.current) setItineraryKey((key) => key + 1);
  }, [refreshItinerary]);

  // Declared above the focus effect, which lists its refresh as a dependency.
  const ai = useAiItinerary({
    groupId,
    socket,
    connected,
    currentUserId,
    seedJob: aiJob,
    onItineraryChanged: refreshItinerary,
    onDone: handleAiDone,
  });
  const refreshAi = ai.refresh;

  useFocusEffect(
    useCallback(() => {
      loadAll();
      refreshAi();
    }, [loadAll, refreshAi])
  );

  // A notification tap lands here as `initialTab`, also when this group is
  // already open on another tab. Clearing the param once it is used is what
  // lets a later tap carrying the same tab register as a change.
  useEffect(() => {
    if (!initialTab) return;
    setTab(initialTab);
    navigation.setParams({ initialTab: undefined });
  }, [initialTab, navigation]);

  // "+ Task" on My Day picked this group: its Tasks tab, with the New task
  // sheet already open, as if "+ Task" had been tapped here.
  const newTask = route.params?.newTask;
  useEffect(() => {
    if (!newTask) return;
    setTab('tasks');
    setSheetSeed(null);
    setTaskSheetOpen(true);
    navigation.setParams({ newTask: undefined });
  }, [newTask, navigation]);

  useEffect(() => {
    let active = true;
    setAiNudgeDismissed(true);
    AsyncStorage.getItem(`${AI_NUDGE_KEY}.${groupId}`)
      .then((value) => {
        if (active) setAiNudgeDismissed(value === '1');
      })
      .catch(() => {
        if (active) setAiNudgeDismissed(false);
      });
    return () => {
      active = false;
    };
  }, [groupId]);

  // The feed as it stands, for socket handlers that need to know what a
  // removed card was about.
  const messagesRef = useRef(messages);
  useEffect(() => {
    messagesRef.current = messages;
    latestMessageAt.current = messages.length ? messages[messages.length - 1].createdAt : null;
  }, [messages]);

  // Live updates over the socket replace polling: new messages and activity
  // cards are pushed the instant they're saved, typing is relayed, and a
  // reconnect fetches only what was missed while the connection was down.
  useEffect(() => {
    if (!socket || !connected) return undefined;
    socket.emit('group:open', { groupId });

    const appendUnique = (message) =>
      setMessages((prev) => (prev.some((m) => m._id === message._id) ? prev : [...prev, message]));

    const inThisGroup = (message) =>
      String(message?.group?._id ?? message?.group) === String(groupId);

    // Something added anywhere arrives as a card: its tab is brought up to date too.
    const onMessage = ({ message } = {}) => {
      if (!message || !inThisGroup(message)) return;
      appendUnique(message);
      refreshForCard(message.type);
    };

    const onMessageDeleted = ({ message } = {}) => {
      if (inThisGroup(message)) applyDeleted(message);
    };

    // A card changed in place: a gallery card gained or lost a photo.
    const onMessageUpdated = ({ message } = {}) => {
      if (!message || !inThisGroup(message)) return;
      setMessages((prev) => prev.map((m) => (m._id === message._id ? message : m)));
      refreshForCard(message.type);
    };

    // Cards whose subject is gone (deleted, or a completed task reopened).
    const onMessagesRemoved = ({ groupId: g, messageIds = [] } = {}) => {
      if (String(g) !== String(groupId) || !messageIds.length) return;
      const gone = new Set(messageIds);
      const types = new Set(
        messagesRef.current.filter((m) => gone.has(m._id)).map((m) => m.type)
      );
      setMessages((prev) => prev.filter((m) => !gone.has(m._id)));
      types.forEach(refreshForCard);
    };

    const hideTyping = (userId) => {
      delete typingTimers.current[userId];
      setTypingUsers((prev) => {
        if (!prev[userId]) return prev;
        const next = { ...prev };
        delete next[userId];
        return next;
      });
    };

    const onTyping = ({ groupId: g, userId, name, typing } = {}) => {
      if (String(g) !== String(groupId) || userId === currentUserId) return;
      clearTimeout(typingTimers.current[userId]);
      if (!typing) return hideTyping(userId);
      setTypingUsers((prev) => (prev[userId] ? prev : { ...prev, [userId]: name }));
      typingTimers.current[userId] = setTimeout(() => hideTyping(userId), TYPING_HIDE_MS);
    };

    // My messages' ticks moved on: someone's phone got them, or someone read
    // them (only the sender is told; see the server's messageReceipts).
    const RANK = { sent: 1, delivered: 2, read: 3 };
    const onReceipts = ({ groupId: g, receipts = [] } = {}) => {
      if (String(g) !== String(groupId) || !receipts.length) return;
      const next = new Map(receipts.map((r) => [r._id, r.receipt]));
      setMessages((prev) =>
        prev.map((m) => {
          const receipt = next.get(m._id);
          // Never backwards: two pieces of news can cross on the way.
          if (!receipt || (RANK[m.receipt] ?? 0) >= RANK[receipt]) return m;
          return { ...m, receipt };
        })
      );
    };

    // Catch up on anything sent while we were disconnected, and on the
    // ticks and reactions of the latest messages, which may have moved on.
    (async () => {
      if (!latestMessageAt.current) return;
      try {
        const missed = await fetchMessages(groupId, { after: latestMessageAt.current });
        missed.forEach(appendUnique);
        const latest = await fetchMessages(groupId, { limit: 40 });
        const fresh = new Map(latest.map((m) => [m._id, m]));
        setMessages((prev) => prev.map((m) => fresh.get(m._id) ?? m));
      } catch {
        // The next reconnect (or reopening the screen) retries.
      }
    })();

    // Removed by the admin (or left on another device) while the chat is open.
    const onMemberLeft = (event) => {
      if (event.groupId !== groupId || event.userId !== currentUserId) return;
      // Not focused means Group Info is on top and handles it (e.g. we just left).
      if (!navigation.isFocused()) return;
      AppAlert.alert('You are no longer in this group');
      navigation.navigate('MainTabs');
    };

    // The admin deleted the whole group. Whatever screen of it is open (an
    // expense, a day being edited...) there is nothing left to show, so go
    // home. Group Info handles it itself, including for the admin who did it.
    const onGroupDeleted = (event) => {
      if (event.groupId !== groupId) return;
      const routes = navigation.getState()?.routes ?? [];
      if (routes[routes.length - 1]?.name === 'GroupDetail') return;
      AppAlert.alert('Group deleted', `"${event.name}" was deleted by its admin.`);
      navigation.navigate('MainTabs');
    };

    const onReminderChanged = (event) => {
      if (String(event?.groupId) === String(groupId)) refreshReminders();
    };

    // Someone added, changed, ticked, claimed or removed a task: the lists
    // follow without a pull to refresh.
    const onTaskChanged = (event) => {
      if (String(event?.groupId) !== String(groupId)) return;
      const id = String(event.taskId ?? event.task?._id ?? '');
      if (event.action === 'deleted') {
        setTasks((prev) => prev.filter((t) => String(t._id) !== id));
        return;
      }
      if (!event.task) {
        fetchTasks(groupId).then(setTasks).catch(() => {});
        return;
      }
      setTasks((prev) =>
        prev.some((t) => String(t._id) === id)
          ? prev.map((t) => (String(t._id) === id ? event.task : t))
          : [event.task, ...prev]
      );
    };

    socket.on('message:new', onMessage);
    socket.on('message:deleted', onMessageDeleted);
    socket.on('message:updated', onMessageUpdated);
    socket.on('message:receipts', onReceipts);
    socket.on('message:removed', onMessagesRemoved);
    socket.on('typing', onTyping);
    socket.on('group:member-left', onMemberLeft);
    socket.on('group:deleted', onGroupDeleted);
    socket.on('reminder:changed', onReminderChanged);
    socket.on('task:changed', onTaskChanged);
    // An admin turned chat or calls off (or back on): follow it straight away.
    const onGroupSettings = (event) => {
      if (String(event?.groupId) !== String(groupId)) return;
      setGroup((prev) =>
        prev
          ? {
              ...prev,
              ...('chatLocked' in event ? { chatLocked: Boolean(event.chatLocked) } : {}),
              ...('callsDisabled' in event ? { callsDisabled: Boolean(event.callsDisabled) } : {}),
            }
          : prev
      );
    };
    socket.on('group:settings', onGroupSettings);
    return () => {
      socket.off('group:settings', onGroupSettings);
      socket.off('task:changed', onTaskChanged);
      socket.off('message:new', onMessage);
      socket.off('message:deleted', onMessageDeleted);
      socket.off('message:updated', onMessageUpdated);
      socket.off('message:receipts', onReceipts);
      socket.off('message:removed', onMessagesRemoved);
      socket.off('typing', onTyping);
      socket.off('group:member-left', onMemberLeft);
      socket.off('group:deleted', onGroupDeleted);
      socket.off('reminder:changed', onReminderChanged);
    };
  }, [
    socket,
    connected,
    groupId,
    currentUserId,
    navigation,
    applyDeleted,
    refreshForCard,
    refreshReminders,
  ]);

  // Drop any pending typing timers when leaving the screen.
  useEffect(() => () => Object.values(typingTimers.current).forEach(clearTimeout), []);

  // Offer a task whenever the newest chat message reads like a to-do.
  useEffect(() => {
    const last = [...messages].reverse().find((m) => m.type === 'text' && !m.deletedAt);
    if (!last || handledSuggestions.current.has(last._id)) {
      setSuggestion(null);
      return;
    }
    const detected = detectTask(last.text);
    setSuggestion(
      detected
        ? {
            messageId: last._id,
            title: detected.title,
            text: last.text,
            from: last.sender,
            at: last.createdAt,
            source: {
              message: last._id,
              user: last.sender?._id,
              text: last.text,
              at: last.createdAt,
            },
          }
        : null
    );
  }, [messages]);

  const dismissSuggestion = () => {
    if (suggestion) handledSuggestions.current.add(suggestion.messageId);
    setSuggestion(null);
  };

  const handleDeleteMessage = async (message) => {
    try {
      applyDeleted(await deleteMessage(groupId, message._id));
    } catch (err) {
      AppAlert.alert('Could not delete', err.message);
    }
  };

  const handleSend = async (text, replyTo) => {
    try {
      const message = await sendMessage(groupId, text, replyTo?._id);
      // The server also pushes this back over the socket; keep whichever lands first.
      setMessages((prev) => (prev.some((m) => m._id === message._id) ? prev : [...prev, message]));
    } catch (err) {
      if (err.code === 'CHAT_LOCKED') {
        setGroup((prev) => (prev ? { ...prev, chatLocked: true } : prev));
        AppAlert.alert('Chat is turned off', 'Only admins can send messages in this group right now.');
        return;
      }
      AppAlert.alert('Could not send', err.message);
    }
  };

  // A photo, document or voice note. It shows in the feed straight away from
  // the file on the phone, marked pending, and is swapped for the server's
  // message once the upload lands (or dropped again if it fails).
  const handleSendAttachment = async (file, { durationMs, replyTo } = {}) => {
    const localId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const type = file.type?.startsWith('image/') ? 'image' : file.type?.startsWith('audio/') ? 'audio' : 'file';
    setPendingUploads((prev) => [
      ...prev,
      {
        _id: localId,
        pending: true,
        type,
        text: '',
        sender: { _id: currentUserId, name: user?.name },
        createdAt: new Date().toISOString(),
        attachment: { localUri: file.uri, name: file.name, size: file.size, durationMs },
        replyTo: replyTo ?? null,
      },
    ]);
    try {
      const message = await sendAttachment(groupId, file, { durationMs, replyTo: replyTo?._id });
      setMessages((prev) => (prev.some((m) => m._id === message._id) ? prev : [...prev, message]));
      if (type === 'image') refreshPhotos();
    } catch (err) {
      AppAlert.alert('Could not send', `${file.name}: ${err.message}`);
    } finally {
      setPendingUploads((prev) => prev.filter((m) => m._id !== localId));
    }
  };

  // Throttled: a burst of keystrokes becomes one event per TYPING_THROTTLE_MS.
  const handleTyping = (isTyping) => {
    if (!socket || !connected) return;
    const now = Date.now();
    if (isTyping && now - lastTypingSent.current < TYPING_THROTTLE_MS) return;
    lastTypingSent.current = isTyping ? now : 0;
    socket.emit('typing', { groupId, typing: isTyping });
  };

  const openTaskSheet = (seed = null) => {
    setSheetSeed(seed);
    setTaskSheetOpen(true);
  };

  // Put a saved task in the list, wherever it came from. The socket may have
  // delivered it already, so it is replaced rather than added twice.
  const upsertTask = (task) =>
    setTasks((prev) =>
      prev.some((t) => t._id === task._id) ? prev.map((t) => (t._id === task._id ? task : t)) : [task, ...prev]
    );

  const taskTabs = useMemo(() => tabsFor(group, tasks), [group, tasks]);
  const activeTaskList = taskTabs.includes(taskList) ? taskList : taskTabs[0];

  const handleCreateTask = async (payload, ensure = { kind: 'none' }) => {
    try {
      let task = await createTask(groupId, {
        ...payload,
        ...(ensure.kind === 'timer' ? { alert: { kind: 'timer', minutes: ensure.minutes } } : {}),
      });
      setTaskSheetOpen(false);
      if (suggestion) handledSuggestions.current.add(suggestion.messageId);
      setSuggestion(null);
      upsertTask(task);
      setTaskList(listOf(task));

      if (ensure.kind === 'reminder' && task.dueAt) {
        // The task is saved either way: a reminder that fails is said so, and
        // can be set again from the task.
        try {
          const reminder = await createReminder(groupId, {
            task: task._id,
            title: task.title,
            remindAt: task.dueAt,
            audience: ensure.audience,
            icon: 'alarm-outline',
            ...(ensure.earlyMinutes ? { earlyMinutes: ensure.earlyMinutes } : {}),
            ...(ensure.repeatWeekly ? { repeatWeekly: true } : {}),
          });
          task = { ...task, alert: { kind: 'reminder', reminderId: reminder._id } };
          upsertTask(task);
          linkReminder(task, reminder._id);
          refreshReminders();
          syncReminderAlarms();
          ensureAlarmPermissions().then((allowed) => allowed && syncReminderAlarms());
        } catch (err) {
          AppAlert.alert('Task saved, but the reminder was not set', err.message);
        }
      }

      if (!connected) setMessages(await fetchMessages(groupId));
      // The "set a reminder?" prompt is only for a task that has nothing
      // making sure it gets done, and never for a shopping or packing item.
      if (ensure.kind === 'none' && !isQuietList(listOf(task))) setSavedTask(task);
    } catch (err) {
      AppAlert.alert('Could not save task', err.message);
    }
  };

  // The bar on top of a shopping list: no sheet, no prompt.
  const handleQuickAddTask = async (payload) => {
    try {
      upsertTask(await createTask(groupId, { ...payload, list: activeTaskList, quiet: true }));
    } catch (err) {
      AppAlert.alert('Could not add it', err.message);
      throw err;
    }
  };

  // "I'm at the shop": tells the group in the chat, so anyone can add what
  // they need while there is still time. Asked first: it posts a message.
  const handleAtShop = () => {
    AppAlert.alert('Tell the group you are at the shop?', 'A message goes in the chat so everyone can add what they need.', [
      { text: 'Not now', style: 'cancel' },
      {
        text: 'Tell them',
        onPress: () => handleSend("\u{1F6CD}\uFE0F I'm at the shop. Add anything you need to the grocery list now."),
      },
    ]);
  };

  // "I'll bring it", or giving it back.
  const handleClaimTask = async (task, claim) => {
    try {
      upsertTask(await updateTask(task._id, { claimedBy: claim ? currentUserId : null }));
    } catch (err) {
      // Somebody else got there first: show who.
      fetchTasks(groupId).then(setTasks).catch(() => {});
      AppAlert.alert(
        err.code === 'CLAIM_TAKEN' || err.status === 409 ? 'Already taken' : 'Could not update it',
        err.message
      );
    }
  };

  // A card moved to another column of the board.
  const handleMoveTask = async (task, stage) => {
    setTasks((prev) =>
      prev.map((t) => (t._id === task._id ? { ...t, stage, status: stage === 'done' ? 'done' : 'open' } : t))
    );
    try {
      upsertTask(await updateTask(task._id, { stage }));
      await refreshMessages();
    } catch (err) {
      setTasks((prev) => prev.map((t) => (t._id === task._id ? task : t)));
      AppAlert.alert('Could not move the card', err.message);
    }
  };

  const adminId = group?.admin ?? group?.createdBy?._id ?? group?.createdBy;

  // Creating, editing, switching and deleting reminders, and the sheet for it.
  const reminderActions = useReminderActions({
    groupId,
    userId: currentUserId,
    adminId,
    setReminders,
    onCreated: async () => {
      setTab('reminders');
      if (!connected) setMessages(await fetchMessages(groupId));
    },
  });

  // Home's "Add reminder" picked this group: its Reminders tab, sheet open.
  const newReminder = route.params?.newReminder;
  useEffect(() => {
    if (!newReminder) return;
    setTab('reminders');
    reminderActions.openNew();
    navigation.setParams({ newReminder: undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newReminder, navigation]);

  // Both of these open the reminder sheet filled in rather than setting the
  // reminder outright: it rings on people's phones, so the time is confirmed first.
  const handleRemindFromSuggestion = () => {
    if (!suggestion) return;
    handledSuggestions.current.add(suggestion.messageId);
    reminderActions.openNew({
      title: suggestion.title,
      subtitle: `Mentioned by ${suggestion.from?.name ?? 'a member'}`,
      remindAt: defaultRemindAt(null),
    });
    setSuggestion(null);
  };

  const handleSetReminderForTask = () => {
    const task = savedTask;
    setSavedTask(null);
    if (!task) return;
    reminderActions.openNew({
      title: task.title,
      subtitle: 'Task reminder',
      remindAt: defaultRemindAt(task.dueAt),
      taskId: task._id,
    });
  };

  const handleToggleTask = async (task) => {
    const nextStatus = task.status === 'done' ? 'open' : 'done';
    setTasks((prev) =>
      prev.map((t) => (t._id === task._id ? { ...t, status: nextStatus } : t))
    );
    try {
      let updated = await updateTask(task._id, { status: nextStatus });
      // Keep the reminder link if the server's answer leaves it out.
      if (!updated.alert && task.alert) updated = { ...updated, alert: task.alert };
      setTasks((prev) => prev.map((t) => (t._id === updated._id ? updated : t)));
      if (nextStatus === 'done') afterTaskStatus(updated, 'done').then(refreshReminders);
      // "Task completed" comes and goes in the chat with this.
      await refreshMessages();
      // Ticking a task switched its reminder off. Unticking leaves it off
      // until asked: it may be about a time that has passed.
      const reminderId = updated.alert?.kind === 'reminder' ? updated.alert.reminderId : null;
      if (nextStatus === 'open' && reminderId) {
        AppAlert.alert('Turn the reminder back on?', `"${updated.title}" had a reminder.`, [
          { text: 'Not now', style: 'cancel' },
          {
            text: 'Turn on',
            onPress: async () => {
              try {
                await updateReminder(reminderId?._id ?? reminderId, { enabled: true });
                refreshReminders();
                syncReminderAlarms();
              } catch (err) {
                AppAlert.alert('Could not turn it on', err.message);
              }
            },
          },
        ]);
      } else if (reminderId) {
        refreshReminders();
        syncReminderAlarms();
      }
    } catch (err) {
      setTasks((prev) => prev.map((t) => (t._id === task._id ? task : t))); // roll back
      AppAlert.alert('Could not update task', err.message);
    }
  };

  const refreshMessages = async () => {
    try {
      if (!connected) setMessages(await fetchMessages(groupId));
    } catch {
      // A stale chat feed is fine; the next poll or focus reloads it.
    }
  };

  const nextDayNumber = useMemo(() => lowestFreeDayNumber(itineraryDays), [itineraryDays]);
  // A Date whose identity only changes when the day itself does.
  const nextDayTime = dateForDayNumber(nextDayNumber, group?.startDate, itineraryDays);
  const nextDayDate = useMemo(() => new Date(nextDayTime), [nextDayTime]);

  const handleCreateDay = async (payload) => {
    try {
      const day = await createItineraryDay(groupId, { ...payload, dayNumber: nextDayNumber });
      setDaySheetOpen(false);
      // The server also announces the write (`itinerary:updated`), and that
      // refetch can land first; keep whichever copy of the day arrives last.
      setItineraryDays((prev) =>
        [...prev.filter((d) => d._id !== day._id), day].sort((a, b) => a.dayNumber - b.dayNumber)
      );
      await refreshMessages();
    } catch (err) {
      AppAlert.alert('Could not add day', err.message);
      // A conflict means the list on screen is stale: another member took this
      // day number first, or AI has just started planning.
      if (err.status === 409) refreshItinerary();
    }
  };

  // The server turns away itinerary edits while AI is writing the plan, so
  // every way into one says so up front. True when it has stopped the action.
  const blockedByAi = () => {
    if (!ai.running) return false;
    AppAlert.alert(...AI_ALERTS.running);
    return true;
  };

  const openDaySheet = () => {
    if (!blockedByAi()) setDaySheetOpen(true);
  };

  const openEditDay = (day) => {
    if (blockedByAi()) return;
    navigation.navigate('EditItineraryDay', { day, groupName: group?.name, adminId, adminIds: groupAdminIds(group) });
  };

  // A tap on a stop of the itinerary: tick it off, or take the tick back
  // (`done` true, false or null; see utils/itineraryProgress.js). Shown at
  // once, then the server's copy of the day replaces the guess; a refusal
  // puts the old mark back. 404/409 mean the itinerary moved under us (a
  // deleted stop, an AI replan), and a refetch says more than an alert would.
  const toggleActivityDone = async (dayId, activityId, done) => {
    if (blockedByAi()) return;
    const before = itineraryDays;
    setItineraryDays((prev) =>
      prev.map((d) =>
        d._id !== dayId
          ? d
          : { ...d, activities: d.activities.map((a) => (a._id === activityId ? { ...a, done } : a)) }
      )
    );
    try {
      const { day } = await updateItineraryActivity(dayId, activityId, { done });
      setItineraryDays((prev) => prev.map((d) => (d._id === day._id ? day : d)));
    } catch (err) {
      setItineraryDays(before);
      if (err.status === 404 || err.status === 409) refreshItinerary();
      else AppAlert.alert('Could not update the stop', err.message);
    }
  };

  // "Change by voice" in the itinerary's + menu: Tell Daizo, reading what is
  // said as a change to this trip's plan (swap, add, move, suggestions).
  const openVoicePlanner = () => {
    if (!isGroupAdmin(group, currentUserId)) {
      AppAlert.alert('Only admins can do this', 'Only a group admin can change the itinerary.');
      return;
    }
    setTellFocus('itinerary');
    setTellOpen(true);
  };

  // "Plan with AI" / "Replan with AI" in the + menu, the nudge's chip, and the
  // failed banner's "Try again": whether this replaces days is worked out
  // afresh each time, from the days on screen now.
  const openAiPlanner = () => {
    if (blockedByAi()) return;
    // Unknown (the status hasn't answered yet) still goes through; the
    // preferences screen checks again before it shows its form.
    if (ai.configured === false || ai.configured === null) {
      AppAlert.alert(...AI_ALERTS.notConfigured);
      return;
    }
    const open = (replace) =>
      navigation.navigate('AiItineraryPrefs', {
        groupId,
        groupName: group?.name,
        replace,
        from: 'group',
      });
    if (!itineraryDays.length) {
      open(false);
      return;
    }
    if (voiceReplan) {
      openVoicePlanner();
      return;
    }
    // The server's rule (an admin, or whoever created every day), checked here
    // first so the form isn't filled in for nothing. Any admin counts.
    const canReplace =
      isGroupAdmin(group, currentUserId) ||
      itineraryDays.every((d) => String(d.createdBy?._id ?? d.createdBy) === String(currentUserId));
    if (!canReplace) {
      AppAlert.alert(...AI_ALERTS.replaceForbidden);
      return;
    }
    AppAlert.alert('Replace itinerary?', replaceConfirmMessage(itineraryDays.length), [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Replace', style: 'destructive', onPress: () => open(true) },
    ]);
  };

  const dismissAiNudge = () => {
    setAiNudgeDismissed(true);
    AsyncStorage.setItem(`${AI_NUDGE_KEY}.${groupId}`, '1').catch(() => {});
  };

  const openUploadPhotos = () => {
    navigation.navigate('UploadPhotos', { groupId, groupName: group?.name });
  };

  const openUploadVideos = () => {
    navigation.navigate('UploadPhotos', { groupId, groupName: group?.name, media: 'video' });
  };

  const openFaceScan = () => {
    navigation.navigate('FaceScan', { groupId, groupName: group?.name });
  };

  // A task opens in the task sheet, filled in, not on a screen of its own.
  // The list's own copy is the freshest; a card's may be a summary.
  const openTask = (task) => {
    if (!task?._id) return;
    setEditingTask(tasks.find((t) => String(t._id) === String(task._id)) ?? task);
  };

  // ---- Chat cards ----------------------------------------------------------
  // A tap on a card goes to that thing's tab and opens it there: tasks and
  // expenses on their own screens, a reminder in its sheet, and stays,
  // attractions and gallery items by the tab itself (see `focus`).

  const openTaskFromCard = (task) => {
    setTab('tasks');
    openTask(task);
  };

  const openExpenseFromCard = (expense) => {
    setTab('expenses');
    if (expense?._id) openExpense(expense);
  };

  // The list on screen if it has the item, else a fresh one from the server
  // (another member's card can arrive before their item is in this phone's
  // list), or null when the server can't be reached.
  const listWith = async (key, list, fetcher, setter, id) =>
    list.some((item) => item._id === id) ? list : refreshList(key, fetcher, setter);

  // Switches to the card's tab and resolves to the list holding its item once
  // there is one, or to null when the tap has been overtaken meanwhile (the
  // person moved on) or the server can't be reached (the tab shows what it has).
  const listForCard = async (tabKey, item, list, fetcher, setter) => {
    const tap = { tab: tabKey };
    pendingCard.current = tap;
    setTab(tabKey);
    if (!item?._id) return null;
    const fresh = await listWith(tabKey, list, fetcher, setter, item._id);
    if (pendingCard.current !== tap) return null;
    pendingCard.current = null;
    return fresh;
  };

  const openReminderFromCard = async (reminder) => {
    const list = await listForCard('reminders', reminder, reminders, fetchReminders, setReminders);
    const found = list?.find((item) => item._id === reminder._id);
    if (found) reminderActions.openEdit(found);
  };

  const focusFromCard = async (tabKey, item, list, fetcher, setter) => {
    const fresh = await listForCard(tabKey, item, list, fetcher, setter);
    if (!fresh) return;
    if (fresh.some((entry) => entry._id === item._id)) {
      setFocus({ tab: tabKey, id: item._id });
    } else {
      AppAlert.alert('Not there any more', 'It was deleted after this card was posted.');
    }
  };
  const openStayFromCard = (stay) => focusFromCard('stays', stay, stays, fetchStays, setStays);
  const openAttractionFromCard = (attraction) =>
    focusFromCard('attractions', attraction, attractions, fetchAttractions, setAttractions);
  // A tap on someone's photo or name in the chat: their profile (yours: nothing).
  const openMemberFromChat = useCallback(
    (sender) => {
      if (!sender?._id || String(sender._id) === String(currentUserId)) return;
      const member = group?.members?.find((m) => String(m?._id) === String(sender._id)) ?? sender;
      navigation.navigate('MemberProfile', {
        member,
        groupId,
        isAdmin: groupAdminIds(group).includes(String(sender._id)),
        viewerIsAdmin: isGroupAdmin(group, currentUserId),
      });
    },
    [group, groupId, currentUserId, navigation]
  );

  const openMediaFromCard = (photo) => focusFromCard('gallery', photo, photos, fetchPhotos, setPhotos);
  const focusIdFor = (tabKey) => (focus?.tab === tabKey ? focus.id : null);

  // The gallery has already asked "are you sure?". Resolves to true once the
  // photos are gone, so it knows to leave selection mode.
  const handleDeletePhotos = async (toDelete) => {
    try {
      const deletedIds = new Set(await deletePhotos(toDelete.map((p) => p._id)));
      setPhotos((prev) => prev.filter((p) => !deletedIds.has(p._id)));
      const kept = toDelete.length - deletedIds.size;
      if (kept) {
        AppAlert.alert(
          'Some were kept',
          `${kept} could not be deleted. Only the person who uploaded a photo or video can delete it.`
        );
      }
      return true;
    } catch (err) {
      AppAlert.alert('Could not delete', err.message);
      return false;
    }
  };

  // Attraction → a day of the itinerary: pick the day, then the usual Add
  // Activity screen opens with the name and address filled in.
  const addAttractionToDay = async (attraction) => {
    let days = itineraryDays;
    if (!days.length) {
      try {
        days = await fetchItinerary(groupId);
      } catch {
        days = [];
      }
    }
    if (!days.length) {
      AppAlert.alert('No itinerary yet', 'Add a day in the Itinerary tab first, then you can put places on it.');
      return;
    }
    const open = (day) =>
      navigation.navigate('AddActivity', {
        day,
        prefill: { title: attraction.name, location: attraction.address ?? '' },
      });
    const sorted = [...days].sort((a, b) => (a.dayNumber ?? 0) - (b.dayNumber ?? 0));
    AppAlert.alert(`Add ${attraction.name} to`, 'Pick a day of the trip.', [
      ...sorted.slice(0, 8).map((day) => ({ text: `Day ${day.dayNumber} · ${day.title}`, onPress: () => open(day) })),
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const handleAddAttraction = async (payload) => {
    try {
      const attraction = await createAttraction(groupId, payload);
      setAttractionSheetOpen(false);
      setAttractionPrefill(null);
      setAttractions((prev) => [...prev, attraction]);
      await refreshMessages();
      // Said out loud, so nobody wonders where the place went.
      setTimeout(
        () =>
          AppAlert.alert('Added to the trip', `${attraction.name} is in Nearby attractions below. Put it on a day too?`, [
            { text: 'Not now', style: 'cancel' },
            { text: 'Add to itinerary', onPress: () => addAttractionToDay(attraction) },
          ]),
        450
      );
    } catch (err) {
      AppAlert.alert('Could not add attraction', err.message);
    }
  };

  const handleToggleSaveAttraction = async (attraction) => {
    const saved = attraction.savedBy?.some((id) => (id?._id ?? id) === currentUserId);
    const optimistic = {
      ...attraction,
      savedBy: saved
        ? attraction.savedBy.filter((id) => (id?._id ?? id) !== currentUserId)
        : [...(attraction.savedBy ?? []), currentUserId],
    };
    setAttractions((prev) => prev.map((a) => (a._id === attraction._id ? optimistic : a)));
    try {
      const updated = await toggleSaveAttraction(attraction._id);
      setAttractions((prev) => prev.map((a) => (a._id === updated._id ? updated : a)));
    } catch (err) {
      setAttractions((prev) => prev.map((a) => (a._id === attraction._id ? attraction : a)));
      AppAlert.alert('Could not update bookmark', err.message);
    }
  };

  const handleDeleteAttraction = (attraction) => {
    AppAlert.alert('Delete attraction', `Remove ${attraction.name}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteAttraction(attraction._id);
            setAttractions((prev) => prev.filter((a) => a._id !== attraction._id));
            await refreshMessages();
          } catch (err) {
            AppAlert.alert('Could not delete attraction', err.message);
          }
        },
      },
    ]);
  };

  const handleAddStay = async (payload) => {
    try {
      const stay = await createStay(groupId, payload);
      setStaySheetOpen(false);
      setStayPrefill(null);
      setStays((prev) =>
        [...prev, stay].sort((a, b) => new Date(a.checkIn) - new Date(b.checkIn))
      );
      await refreshMessages();
    } catch (err) {
      AppAlert.alert('Could not add stay', err.message);
    }
  };

  // A suggested place opens the ordinary add sheet, filled in: the member
  // sees and can change everything before it is saved.
  const openSuggestedStay = (item) => {
    setStayPrefill(item);
    setStaySheetOpen(true);
  };
  const openSuggestedAttraction = (item) => {
    setAttractionPrefill(item);
    setAttractionSheetOpen(true);
  };

  // `payload` is what SetDestinationSheet built: the picked country and state.
  const handleSetDestination = async (payload) => {
    try {
      const updated = await setGroupDestination(groupId, payload);
      setGroup((prev) => ({ ...prev, ...updated }));
      setDestinationSheetOpen(false);
    } catch (err) {
      AppAlert.alert('Could not save the destination', err.message);
    }
  };

  const handleToggleStayStatus = async (stay) => {
    const status = NEXT_STAY_STATUS[stay.status] ?? 'confirmed';
    try {
      const updated = await updateStay(stay._id, { status });
      setStays((prev) => prev.map((s) => (s._id === updated._id ? updated : s)));
      await refreshMessages();
    } catch (err) {
      AppAlert.alert('Could not update stay', err.message);
    }
  };

  const handleReviewStay = async (payload) => {
    try {
      const updated = await updateStay(reviewingStay._id, payload);
      setReviewingStay(null);
      setStays((prev) => prev.map((s) => (s._id === updated._id ? updated : s)));
    } catch (err) {
      AppAlert.alert('Could not save review', err.message);
    }
  };

  const handleDeleteStay = (stay) => {
    AppAlert.alert('Delete stay', `Remove ${stay.name}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteStay(stay._id);
            setStays((prev) => prev.filter((s) => s._id !== stay._id));
            await refreshMessages();
          } catch (err) {
            AppAlert.alert('Could not delete stay', err.message);
          }
        },
      },
    ]);
  };

  const openAddExpense = () => {
    setActionsOpen(false);
    navigation.navigate('AddExpense', { groupId, members: group?.members ?? [] });
  };

  // Settle up / Received on the Balances card: asks first, then records that
  // the payment happened (the money itself moves outside the app) and reloads
  // the tab, whose debts come back with the first page.
  // Pulling the Expenses tab down reads its first page (and totals) again.
  const pullExpenses = async () => {
    setRefreshingExpenses(true);
    await refreshList('expenses', fetchExpensePage, showExpensePage);
    if (mounted.current) setRefreshingExpenses(false);
  };

  // Simplify debts from the Balances card: the group-wide setting (the same
  // switch as in Group info), then the balances again, as the server now works them out.
  const [simplifyBusy, setSimplifyBusy] = useState(false);
  const toggleSimplify = async (next) => {
    if (simplifyBusy) return;
    setSimplifyBusy(true);
    setExpenseTotals((prev) => (prev ? { ...prev, simplifyDebts: next } : prev));
    try {
      await setSimplifyDebts(groupId, next);
      setGroup((prev) => (prev ? { ...prev, simplifyDebts: next } : prev));
      await refreshList('expenses', fetchExpensePage, showExpensePage);
    } catch (err) {
      setExpenseTotals((prev) => (prev ? { ...prev, simplifyDebts: !next } : prev));
      AppAlert.alert('Could not update Simplify debts', err.message);
    } finally {
      if (mounted.current) setSimplifyBusy(false);
    }
  };

  const settleDebt = (debt) => {
    const from = debt.from?._id;
    const to = debt.to?._id;
    if (!from || !to || recordingPayment) return;
    const iPay = from === currentUserId;
    const other = iPay ? debt.to : debt.from;
    const record = async () => {
      setRecordingPayment(true);
      try {
        await recordPayment(groupId, { from, to, amount: debt.amount });
        await refreshList('expenses', fetchExpensePage, showExpensePage);
      } catch (err) {
        AppAlert.alert('Could not record the payment', err.message);
      } finally {
        if (mounted.current) setRecordingPayment(false);
      }
    };
    AppAlert.alert(
      iPay ? `Settle up with ${other.name}?` : `Did ${other.name} pay you?`,
      iPay
        ? `This records that you paid ${other.name} ${usd(debt.amount)}. Pay them first, in cash or any app you like.`
        : `This records that ${other.name} paid you ${usd(debt.amount)}.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: iPay ? 'I paid' : 'Yes, received', onPress: record },
      ]
    );
  };

  const openExpense = (expense) => {
    navigation.navigate('ExpenseDetail', { expenseId: expense._id, groupName: group?.name, members: group?.members ?? [] });
  };

  // What the "+" offers on each tab: everything on Chat, only that tab's own
  // things elsewhere. A tab with a single action skips the menu and opens it.
  const ACTION = {
    task: {
      key: 'task',
      icon: 'checkmark',
      tint: '#22C55E',
      label: 'Add Task',
      onPress: () => openTaskSheet(null),
    },
    reminder: {
      key: 'reminder',
      icon: 'notifications-outline',
      tint: '#2DD4BF',
      label: 'Add Reminder',
      onPress: () => reminderActions.openNew(),
    },
    expense: {
      key: 'expense',
      icon: 'cash-outline',
      tint: '#22C55E',
      label: 'Add Expense',
      onPress: openAddExpense,
    },
    friends: {
      key: 'friends',
      icon: 'person-add-outline',
      tint: '#2DD4BF',
      label: 'Invite Friends',
      onPress: () => navigation.navigate('GroupInvite', { group }),
    },
    stay: {
      key: 'stay',
      icon: 'bed-outline',
      tint: '#2DD4BF',
      label: 'Add Stay',
      onPress: () => setStaySheetOpen(true),
    },
    attraction: {
      key: 'attraction',
      icon: 'compass-outline',
      tint: '#2DD4BF',
      label: 'Add Attraction',
      onPress: () => setAttractionSheetOpen(true),
    },
    photos: {
      key: 'photos',
      icon: 'images-outline',
      tint: '#2DD4BF',
      label: 'Upload Photos',
      onPress: openUploadPhotos,
    },
    videos: {
      key: 'videos',
      icon: 'videocam-outline',
      tint: '#2DD4BF',
      label: 'Upload Videos',
      onPress: openUploadVideos,
    },
    day: {
      key: 'day',
      icon: 'map-outline',
      tint: '#2DD4BF',
      label: 'Add Day',
      onPress: openDaySheet,
    },
    voicePlan: {
      key: 'voicePlan',
      icon: 'mic-outline',
      tint: '#A78BFA',
      label: 'Change by voice',
      onPress: () => openVoicePlanner(),
    },
    ai: {
      key: 'ai',
      icon: 'sparkles',
      tint: '#4A8CFF',
      label: itineraryDays.length ? 'Replan with AI' : 'Plan with AI',
      onPress: openAiPlanner,
    },
  };

  const memberCount = group?.members?.length ?? 0;

  const headerSubtitle = useMemo(() => {
    if (!group) return '';
    const parts = [`${memberCount} member${memberCount === 1 ? '' : 's'}`];
    if (group?.totalDays) parts.push(`${group.totalDays} days`);
    return parts.join(' · ');
  }, [group, memberCount, group?.totalDays]);

  // While the type is still unknown (no hint, group not loaded) the full bar
  // shows, as it always has; it is trimmed only once the group is known not to
  // be a trip.
  const groupType = group?.groupType ?? groupTypeHint;
  const tripTabsHidden = Boolean(groupType) && groupType !== 'trip';
  const staysHidden = Boolean(groupType) && !STAY_GROUP_TYPES.has(groupType);
  const tabs = !tripTabsHidden ? TABS : staysHidden ? TABS_WITHOUT_STAYS : TABS_WITHOUT_TRIP;

  // --- Guided tour -------------------------------------------------------
  // The tabs chapter runs the first time a group is opened: once the group is
  // known (so the right tabs are up) and its data has landed.
  const { ready: tourReady, isDone: tourDone, start: startTour, registerTarget } = tour;
  useEffect(() => {
    if (loading || !group || !isFocused || !tourReady || tourDone(CHAPTERS.GROUP)) {
      return undefined;
    }
    const timer = setTimeout(
      () => startTour(CHAPTERS.GROUP, { isTrip: !tripTabsHidden, hasStays: !staysHidden }),
      500
    );
    return () => clearTimeout(timer);
  }, [loading, group, isFocused, tourReady, tourDone, startTour, tripTabsHidden, staysHidden]);

  // While the tour describes a tab, that tab is the one showing.
  const tourTab = tour.active?.chapter === CHAPTERS.GROUP ? tour.active.step.tab : null;
  useEffect(() => {
    if (tourTab) setTab(tourTab);
  }, [tourTab]);

  // What the tour can point at here: each tab, the run of extra tabs described
  // together, and the + button (fabRef). A tab is scrolled into view before it
  // is measured. Only while this screen is the one on top.
  const tabKeys = useMemo(() => tabs.map((item) => item.key), [tabs]);
  useEffect(() => {
    if (!isFocused) return undefined;
    const showChip = (key) => {
      const layout = chipLayouts.current[key];
      if (!layout) return;
      // Its right edge in view, with a little room; the first tabs land at 0.
      const x = layout.x + layout.width + spacing.sm - stripViewport.current;
      stripRef.current?.scrollTo({ x: Math.max(0, x), animated: false });
    };
    const off = tabKeys.map((key) =>
      registerTarget(`group-tab-${key}`, {
        prepare: () => showChip(key),
        measure: () => measureView(chipRefs.current[key]),
      })
    );
    const extra = extraTabsFor(!tripTabsHidden).filter((key) => tabKeys.includes(key));
    off.push(
      registerTarget('group-tabs-more', {
        prepare: () => stripRef.current?.scrollToEnd({ animated: false }),
        measure: async () => {
          const rects = (
            await Promise.all(extra.map((key) => measureView(chipRefs.current[key])))
          ).filter(Boolean);
          const bar = await measureView(stripFrameRef.current);
          if (!rects.length || !bar) return null;
          // One box around them all, kept inside the strip's viewport: a tab
          // still partly scrolled off must not open a hole over the padding.
          const left = Math.max(Math.min(...rects.map((r) => r.x)), bar.x + spacing.md);
          const right = Math.min(
            Math.max(...rects.map((r) => r.x + r.width)),
            bar.x + bar.width - spacing.md
          );
          if (right <= left) return null;
          return { x: left, y: rects[0].y, width: right - left, height: rects[0].height };
        },
      })
    );
    return () => off.forEach((unregister) => unregister());
  }, [isFocused, registerTarget, tabKeys, tripTabsHidden]);

  // A notification, a deep link or an older screen can still ask for a tab
  // this group does not have. Chat is where it lands instead.
  useEffect(() => {
    if ((tripTabsHidden && TRIP_ONLY_TABS.has(tab)) || (staysHidden && tab === 'stays')) setTab('chat');
  }, [tripTabsHidden, staysHidden, tab]);

  // Suggested places for the Stays and Attractions tabs: asked for when each
  // tab is first opened, kept for the rest of the visit, asked again when the
  // destination changes. Only a loaded trip has a destination to ask about.
  const isTrip = group?.groupType === 'trip';
  const destination = group?.location ?? '';
  const staySuggestions = usePlaceSuggestions({
    groupId,
    type: 'stay',
    enabled: isTrip && tab === 'stays',
    destination,
  });
  const attractionSuggestions = usePlaceSuggestions({
    groupId,
    type: 'attraction',
    enabled: isTrip && tab === 'attractions',
    destination,
  });
  // The name search on the same two tabs, kept to the same destination. While
  // a search is active its results stand in for the suggestions row.
  const staySearch = usePlaceSearch({
    groupId,
    type: 'stay',
    enabled: isTrip && tab === 'stays',
    destination,
  });
  const attractionSearch = usePlaceSearch({
    groupId,
    type: 'attraction',
    enabled: isTrip && tab === 'attractions',
    destination,
  });
  const isAdmin = isGroupAdmin(group, currentUserId);
  // What the group already added from the suggestions, so the cards say so.
  const stayPlaceIds = useMemo(() => stays.map((stay) => stay.placeId).filter(Boolean), [stays]);
  const attractionPlaceIds = useMemo(
    () => attractions.map((attraction) => attraction.placeId).filter(Boolean),
    [attractions]
  );

  const fabActions = (
    {
      chat: [
        ACTION.task,
        ACTION.reminder,
        ACTION.expense,
        ACTION.friends,
        // Stays are a trip's or an event's (the server refuses them elsewhere).
        !staysHidden && ACTION.stay,
        // Attractions are a trip's alone (the server refuses them elsewhere).
        !tripTabsHidden && ACTION.attraction,
        ACTION.photos,
        ACTION.videos,
      ],
      expenses: [ACTION.expense],
      tasks: [ACTION.task],
      reminders: [ACTION.reminder],
      itinerary: [
        ACTION.day,
        group?.groupType === 'trip' && ACTION.ai,
        // Changing the plan by voice: same rule as AI replan, admins only.
        group?.groupType === 'trip' && itineraryDays.length > 0 && isAdmin && ACTION.voicePlan,
      ],
      gallery: [ACTION.photos, ACTION.videos],
      attractions: [ACTION.attraction],
      stays: [ACTION.stay],
    }[tab] ?? []
  ).filter(Boolean);

  // One action: straight to it. Several: the menu.
  const pressFab = () => {
    if (fabActions.length === 1) {
      setActionsOpen(false);
      fabActions[0].onPress();
    } else {
      setActionsOpen((open) => !open);
    }
  };

  // Each tab has its own actions, so a menu left open does not follow to the
  // next. A card tap or focus meant for another tab is dropped as well.
  useEffect(() => {
    setActionsOpen(false);
    if (pendingCard.current && pendingCard.current.tab !== tab) pendingCard.current = null;
    setFocus((current) => (current && current.tab !== tab ? null : current));
  }, [tab]);

  // Running, or done with the new days still on their way.
  const aiBusy = ai.running || ai.settling;
  // Only once the server has said AI is set up: never while that is unknown,
  // so the nudge can't appear and then take itself back.
  const showAiNudge =
    !loading &&
    ready.itinerary &&
    !itineraryDays.length &&
    group?.groupType === 'trip' &&
    ai.configured === true &&
    !aiBusy &&
    !aiNudgeDismissed;

  // On a wide window the left pane shows the chosen tab, never chat (chat
  // has the right pane): Expenses until another tab is picked.
  const sideDefault = 'expenses';
  const shown = wide && tab === 'chat' ? sideDefault : tab;
  const fabTab = wide ? shown : tab;

  // The tab just picked slides to the middle of the strip, so the tabs after
  // it come into view on the right (and the ones before stay on the left).
  useEffect(() => {
    const layout = chipLayouts.current[shown];
    const viewport = stripViewport.current;
    if (!layout || !viewport) return;
    const max = Math.max(0, stripContent.current - viewport);
    const x = Math.min(max, Math.max(0, layout.x + layout.width / 2 - viewport / 2));
    stripRef.current?.scrollTo({ x, animated: true });
  }, [shown]);
  const stripTabs = wide ? tabs.filter((item) => item.key !== 'chat') : tabs;
  // The swipe pages, in the order of the strip.
  const pageKeys = stripTabs.map((item) => item.key);
  const tabBarEl = (
    <>
      <View ref={stripFrameRef} style={styles.tabBar}>
        <ScrollView
          ref={stripRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          onLayout={(e) => {
            stripViewport.current = e.nativeEvent.layout.width;
          }}
          onContentSizeChange={(width) => {
            stripContent.current = width;
          }}
        >
          {stripTabs.map((item) => {
            const active = shown === item.key;
            return (
              <TouchableOpacity
                key={item.key}
                ref={(node) => {
                  chipRefs.current[item.key] = node;
                }}
                onLayout={(e) => {
                  chipLayouts.current[item.key] = e.nativeEvent.layout;
                }}
                style={[styles.tab, active && styles.tabActive]}
                onPress={() => setTab(item.key)}
                activeOpacity={0.8}
              >
                <Ionicons
                  name={item.icon}
                  size={14}
                  color={active ? theme.accentGreen : theme.textMuted}
                />
                <Text style={[styles.tabText, active && styles.tabTextActive]}>{item.label}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

    </>
  );
  const chatTabEl = (
        <ChatTab
          groupId={groupId}
          onReplaceMessage={replaceMessage}
          chatLocked={chatLockedFor(group, isGroupAdmin(group, currentUserId))}
          onEmojiOpenChange={setChatEmojiOpen}
          messages={feed}
          loading={messagesLoading}
          loadingOlder={loadingOlder}
          onLoadOlder={loadOlderMessages}
          onOpenCamera={openUploadPhotos}
          fabVisible={!suggestion}
          currentUserId={currentUserId}
          suggestion={suggestion}
          onDismissSuggestion={dismissSuggestion}
          onAddSuggestionToTasks={() => openTaskSheet(suggestion)}
          onRemindSuggestion={handleRemindFromSuggestion}
          onSend={handleSend}
          onSendAttachment={handleSendAttachment}
          onDeleteMessage={handleDeleteMessage}
          onTyping={handleTyping}
          typingUsers={Object.values(typingUsers)}
          onOpenExpense={openExpenseFromCard}
          onOpenTask={openTaskFromCard}
          onOpenReminders={openReminderFromCard}
          onOpenStay={openStayFromCard}
          onOpenAttraction={openAttractionFromCard}
          onOpenMedia={openMediaFromCard}
          onOpenMember={openMemberFromChat}
          onTellDaizo={() => {
            setTellFocus(null);
            setTellOpen(true);
          }}
        />
  );
  const tellSheetEl = (
      <TellDaizoSheet
        visible={tellOpen}
        onClose={() => setTellOpen(false)}
        group={group ?? { _id: groupId, name: route.params.name }}
        focus={tellFocus}
        isAdmin={group ? isAdmin : null}
        onDone={(created, draft) => {
          if (draft?.kind === 'itinerary') refreshItinerary();
        }}
      />
  );
  // One tab's content, any tab but chat. `shown` here is the tab asked for:
  // a swipe page draws its own tab, the wide layout the one picked.
  // eslint-disable-next-line no-shadow
  const renderOthers = (shown) => (
    <>
      {shown === 'expenses' && (
        <ExpensesTab
          expenses={expenses}
          totals={expenseTotals}
          savedTotals={savedExpenseTotals}
          groupId={groupId}
          hasMore={expensesHasMore}
          loadingMore={loadingMoreExpenses}
          onLoadMore={loadMoreExpenses}
          loading={loading || !ready.expenses}
          currentUserId={currentUserId}
          onOpenExpense={openExpense}
          onSettle={settleDebt}
          settling={recordingPayment}
          onToggleSimplify={toggleSimplify}
          simplifyBusy={simplifyBusy}
          refreshing={refreshingExpenses}
          onRefresh={pullExpenses}
        />
      )}

      {shown === 'tasks' && (
        <TasksTab
          group={group}
          tasks={tasks}
          loading={loading || !ready.tasks}
          currentUserId={currentUserId}
          list={activeTaskList}
          onListChange={setTaskList}
          onToggle={handleToggleTask}
          onOpenTask={openTask}
          onClaim={handleClaimTask}
          onMove={handleMoveTask}
          onQuickAdd={handleQuickAddTask}
          onAtShop={handleAtShop}
          onSplitBill={() => navigation.navigate('AddExpense', { groupId, members: group?.members ?? [], description: 'Groceries' })}
        />
      )}

      {shown === 'reminders' && <AlarmsOffBanner />}
      {shown === 'reminders' && (
        <RemindersTab
          reminders={reminders}
          loading={loading || !ready.reminders}
          onToggle={reminderActions.toggle}
          onOpen={reminderActions.openEdit}
        />
      )}

      {shown === 'itinerary' && !tripTabsHidden && (
        <View style={styles.flex}>
          {showAiNudge && (
            <View style={styles.aiNudge}>
              <View style={styles.aiNudgeBadge}>
                <Ionicons name="sparkles" size={11} color="#04121C" />
              </View>
              <Text style={styles.aiNudgeText} numberOfLines={1}>
                Let AI plan this trip
              </Text>
              <TouchableOpacity
                style={styles.aiNudgeChip}
                activeOpacity={0.85}
                onPress={openAiPlanner}
              >
                <Text style={styles.aiNudgeChipText}>Plan</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={dismissAiNudge} hitSlop={styles.hitSlop}>
                <Ionicons name="close" size={16} color={theme.textMuted} />
              </TouchableOpacity>
            </View>
          )}

          {/* The working view stands in for the empty state only. `aiBusy`
              covers the gap between "done" and the new days arriving, so "No
              itinerary yet" can't flash in between. */}
          {aiBusy && !itineraryDays.length && !loading && ready.itinerary ? (
            <AiWorkingView title={aiRunningText(ai.job, ai.isMine)} />
          ) : (
            <ItineraryTab
              key={itineraryKey}
              days={itineraryDays}
              loading={loading || !ready.itinerary}
              onAddDay={openDaySheet}
              onEditDay={openEditDay}
              onToggleDone={toggleActivityDone}
            />
          )}
        </View>
      )}

      {shown === 'gallery' && (
        <GalleryTab
          photos={photos}
          loading={loading || !ready.photos}
          currentUserId={currentUserId}
          onAddPhoto={openUploadPhotos}
          onFaceScan={openFaceScan}
          onDeletePhotos={handleDeletePhotos}
          focusId={focusIdFor('gallery')}
          onFocusDone={clearFocus}
        />
      )}

      {shown === 'attractions' && !tripTabsHidden && (
        <AttractionsTab
          header={
            <>
              <PlaceSearch
                type="attraction"
                search={attractionSearch}
                suggestions={attractionSuggestions}
                destination={destination}
                addedPlaceIds={attractionPlaceIds}
                isAdmin={isAdmin}
                onAdd={openSuggestedAttraction}
                onAddToDay={addAttractionToDay}
                onOpen={(item) => setPlaceDetail({ type: 'attraction', item })}
                onSetDestination={() => setDestinationSheetOpen(true)}
              />
              {!attractionSearch.active && (
                <PlaceSuggestions
                  type="attraction"
                  suggestions={attractionSuggestions}
                  addedPlaceIds={attractionPlaceIds}
                  isAdmin={isAdmin}
                  onAdd={openSuggestedAttraction}
                  onOpen={(item) => setPlaceDetail({ type: 'attraction', item })}
                  onSetDestination={() => setDestinationSheetOpen(true)}
                />
              )}
            </>
          }
          attractions={attractions}
          loading={loading || !ready.attractions}
          currentUserId={currentUserId}
          onToggleSave={handleToggleSaveAttraction}
          onAddToDay={addAttractionToDay}
          onDelete={handleDeleteAttraction}
          focusId={focusIdFor('attractions')}
          onFocusDone={clearFocus}
        />
      )}

      {shown === 'stays' && !staysHidden && (
        <StaysTab
          header={
            isTrip ? (
              <>
                <PlaceSearch
                  type="stay"
                  search={staySearch}
                  suggestions={staySuggestions}
                  destination={destination}
                  addedPlaceIds={stayPlaceIds}
                  isAdmin={isAdmin}
                  onAdd={openSuggestedStay}
                  onOpen={(item) => setPlaceDetail({ type: 'stay', item })}
                  onSetDestination={() => setDestinationSheetOpen(true)}
                />
                {!staySearch.active && (
                  <PlaceSuggestions
                    type="stay"
                    suggestions={staySuggestions}
                    addedPlaceIds={stayPlaceIds}
                    isAdmin={isAdmin}
                    onAdd={openSuggestedStay}
                    onOpen={(item) => setPlaceDetail({ type: 'stay', item })}
                    onSetDestination={() => setDestinationSheetOpen(true)}
                  />
                )}
              </>
            ) : null
          }
          stays={stays}
          loading={loading || !ready.stays}
          organiserId={group?.admin ?? group?.createdBy?._id ?? group?.createdBy}
          onToggleStatus={handleToggleStayStatus}
          onDelete={handleDeleteStay}
          onReview={setReviewingStay}
          focusId={focusIdFor('stays')}
          onFocusDone={clearFocus}
        />
      )}

    </>
  );
  const fabEl = (
    <>
      {/* In the chat the button floats above the composer so it never covers
          Send, and steps aside entirely while the keyboard is up. */}
      {(fabTab !== 'chat' || !suggestion) &&
      !(fabTab === 'chat' && (keyboardVisible || chatEmojiOpen)) &&
      !(fabTab === 'tasks' && listLayout(activeTaskList) === 'grocery') ? (
        <View
          style={[
            styles.fabWrap,
            // Pinned, so the screen's padding does not move it: it clears the
            // navigation bar itself.
            {
              bottom:
                fabTab === 'chat'
                  ? composerBottomPadding(insets) + COMPOSER_HEIGHT + 14
                  : insets.bottom + spacing.xl,
            },
          ]}
        >
          {actionsOpen && fabActions.length > 1 && (
            <View style={styles.actionMenu}>
              {fabActions.map((item, index) => (
                <TouchableOpacity
                  key={item.key}
                  style={[styles.actionItem, index > 0 && styles.actionItemBorder]}
                  onPress={() => {
                    setActionsOpen(false);
                    item.onPress();
                  }}
                  activeOpacity={0.7}
                >
                  <View style={[styles.actionIcon, { backgroundColor: `${item.tint}26` }]}>
                    <Ionicons name={item.icon} size={15} color={theme.ink(item.tint)} />
                  </View>
                  <Text style={styles.actionText}>{item.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}

          {fabTab === 'tasks' ? (
            <AddPill innerRef={fabRef} label={addLabel(activeTaskList)} onPress={pressFab} />
          ) : (
            <TouchableOpacity ref={fabRef} style={styles.fab} activeOpacity={0.9} onPress={pressFab}>
              <LinearGradient
                colors={theme.gradient}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.fabInner}
              >
                <Ionicons name={actionsOpen ? 'close' : 'add'} size={26} color="#04121C" />
              </LinearGradient>
            </TouchableOpacity>
          )}
        </View>
      ) : null}

    </>
  );

  return (
    // The chat composer pads itself down to the navigation bar. Every other
    // tab ends in a list and the floating button, so the screen stops above
    // the bar for them. Done as padding because the safe area does not pick
    // up its edges changing while the screen is open.
    <DarkScreen edges={TOP_ONLY} style={!wide && tab !== 'chat' && { paddingBottom: insets.bottom }}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.headerIcon} onPress={navigation.goBack} activeOpacity={0.7}>
          <Ionicons name="chevron-back" size={20} color={theme.text} />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.headerCenter}
          activeOpacity={0.7}
          onPress={() => navigation.navigate('GroupDetail', { groupId })}
        >
          <Avatar name={group?.name ?? route.params?.name ?? '…'} size={36} style={styles.headerAvatar} />
          <View style={styles.headerText}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {group?.name ?? route.params?.name ?? ''}
            </Text>
            <Text style={styles.headerSubtitle} numberOfLines={1}>
              {headerSubtitle}
            </Text>
          </View>
        </TouchableOpacity>

        {/* One call button; it asks Voice or Video. Invite and the group
            settings stay in the group details (tap the name) and the + menu. */}
        <TouchableOpacity
          style={styles.headerIcon}
          activeOpacity={0.7}
          onPress={() => {
            if (callsDisabledIn(group)) {
              AppAlert.alert(
                'Calls are off',
                isGroupAdmin(group, currentUserId)
                  ? 'You turned off calls for this group. Turn them back on in Group info.'
                  : CALLS_DISABLED_TEXT
              );
              return;
            }
            setCallMenuOpen(true);
          }}
          accessibilityLabel="Start a call"
        >
          <Ionicons name="call-outline" size={17} color={theme.text} />
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.headerIcon, styles.headerMic]}
          activeOpacity={0.8}
          onPress={() => {
            // From the itinerary tab, Daizo reads it as a change to the plan.
            setTellFocus(shown === 'itinerary' && group?.groupType === 'trip' ? 'itinerary' : null);
            setTellOpen(true);
          }}
          accessibilityLabel="Tell Daizo: add a reminder, task or expense by voice"
        >
          <Ionicons name="mic" size={18} color="#04121C" />
        </TouchableOpacity>
      </View>

      <Modal visible={callMenuOpen} transparent animationType="fade" onRequestClose={() => setCallMenuOpen(false)}>
        <Pressable style={styles.callMenuBackdrop} onPress={() => setCallMenuOpen(false)}>
          <View style={[styles.callMenu, { top: insets.top + 50 }]}>
            {[
              { key: 'voice', icon: 'call-outline', label: 'Voice call', audioOnly: true },
              { key: 'video', icon: 'videocam-outline', label: 'Video call', audioOnly: false },
            ].map((option, i) => (
              <TouchableOpacity
                key={option.key}
                style={[styles.callMenuItem, i > 0 && styles.callMenuDivider]}
                activeOpacity={0.7}
                onPress={() => {
                  setCallMenuOpen(false);
                  join(groupId, { audioOnly: option.audioOnly, groupName: group?.name });
                  navigation.navigate('Call');
                }}
              >
                <Ionicons name={option.icon} size={18} color={theme.text} />
                <Text style={styles.callMenuText}>{option.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </Pressable>
      </Modal>

      <CallBanner groupId={groupId} groupName={group?.name} navigation={navigation} />

      <AiItineraryBanner
        banner={ai.banner}
        job={ai.job}
        isMine={ai.isMine}
        onOpen={() => setTab('itinerary')}
        onRetry={openAiPlanner}
        onDismiss={ai.dismiss}
      />

      {wide ? (
        <View style={styles.split}>
          <View style={[styles.sidePane, { paddingBottom: insets.bottom }]}>
{tabBarEl}
            {/* The same sideways swipe as on a phone, through the tabs of
                this pane (the chat stays put on the right). */}
            <SwipePager
              index={Math.max(0, pageKeys.indexOf(shown))}
              count={pageKeys.length}
              pageKey={(i) => pageKeys[i]}
              renderPage={(i) => renderOthers(pageKeys[i])}
              onIndexChange={(i) => setTab(pageKeys[i])}
              edgeGuard={30}
              keepVisited={false}
            />
{fabEl}
          </View>
          <View style={styles.paneDivider} />
          <View style={styles.chatPane}>
{chatTabEl}
          </View>
        </View>
      ) : (
        <>
{tabBarEl}
          {/* The tabs side by side: a sideways swipe drags the next one in,
              in the order of the strip. A swipe from the left edge stays the
              system's Back; a right swipe on a message stays Reply (chat is
              the first page, so there is nothing to its left). */}
          <SwipePager
            index={Math.max(0, pageKeys.indexOf(tab))}
            count={pageKeys.length}
            pageKey={(i) => pageKeys[i]}
            renderPage={(i) => (pageKeys[i] === 'chat' ? chatTabEl : renderOthers(pageKeys[i]))}
            onIndexChange={(i) => setTab(pageKeys[i])}
            edgeGuard={30}
            keepVisited={false}
          />
{fabEl}
        </>
      )}

{tellSheetEl}

      <NewTaskSheet
        visible={taskSheetOpen}
        members={group?.members ?? []}
        suggestion={sheetSeed}
        lists={taskTabs}
        list={activeTaskList}
        onClose={() => setTaskSheetOpen(false)}
        onSubmit={handleCreateTask}
      />

      <TaskEditSheet
        task={editingTask}
        members={group?.members ?? []}
        reminders={reminders}
        navigation={navigation}
        onClose={() => setEditingTask(null)}
        onSaved={(task) => {
          upsertTask(task);
          refreshReminders();
        }}
        onDeleted={(task) => {
          setTasks((prev) => prev.filter((t) => String(t._id) !== String(task._id)));
          refreshReminders();
        }}
      />

      <TaskSavedModal
        visible={!!savedTask}
        task={savedTask}
        onSetReminder={handleSetReminderForTask}
        onDismiss={() => setSavedTask(null)}
      />

      <NewItineraryDaySheet
        visible={daySheetOpen}
        nextDayNumber={nextDayNumber}
        defaultDate={nextDayDate}
        onClose={() => setDaySheetOpen(false)}
        onSubmit={handleCreateDay}
      />

      <ReminderSheet {...reminderActions.sheetProps} members={group?.members ?? []} currentUserId={currentUserId} />

      <NewAttractionSheet
        visible={attractionSheetOpen}
        initial={attractionPrefill}
        onClose={() => {
          setAttractionSheetOpen(false);
          setAttractionPrefill(null);
        }}
        onSubmit={handleAddAttraction}
      />

      <NewStaySheet
        visible={staySheetOpen}
        initial={stayPrefill}
        onClose={() => {
          setStaySheetOpen(false);
          setStayPrefill(null);
        }}
        onSubmit={handleAddStay}
      />
      <SetDestinationSheet
        visible={destinationSheetOpen}
        current={group?.destination ?? null}
        currentText={destination}
        onClose={() => setDestinationSheetOpen(false)}
        onSubmit={handleSetDestination}
      />
      <PlaceDetailSheet
        visible={Boolean(placeDetail)}
        type={placeDetail?.type}
        item={placeDetail?.item}
        destination={destination}
        added={
          placeDetail
            ? (placeDetail.type === 'stay' ? stayPlaceIds : attractionPlaceIds).includes(placeDetail.item.placeId) ||
              ((placeDetail.type === 'stay' ? staySuggestions : attractionSuggestions).data?.addedPlaceIds ?? []).includes(
                placeDetail.item.placeId
              )
            : false
        }
        attribution={(placeDetail?.type === 'stay' ? staySuggestions : attractionSuggestions).data?.provider?.attribution}
        onClose={() => setPlaceDetail(null)}
        onAddToDay={(item) => {
          // Same hand-over wait as Add: the day picker opens once this sheet is gone.
          setPlaceDetail(null);
          setTimeout(() => addAttractionToDay(item), 350);
        }}
        onAdd={(item) => {
          // The detail sheet hands over to the add sheet. Android drops a
          // Modal opened while another is still closing, so the second one
          // waits for the slide-out.
          const type = placeDetail?.type;
          setPlaceDetail(null);
          setTimeout(() => (type === 'stay' ? openSuggestedStay(item) : openSuggestedAttraction(item)), 350);
        }}
      />
      <ReviewStaySheet
        visible={Boolean(reviewingStay)}
        stay={reviewingStay}
        onClose={() => setReviewingStay(null)}
        onSubmit={handleReviewStay}
      />
    </DarkScreen>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    gap: 2,
  },
  headerIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerMic: { backgroundColor: theme.accentFill, borderColor: theme.accentFill, marginLeft: 6 },
  callMenuBackdrop: { flex: 1 },
  callMenu: {
    position: 'absolute',
    right: spacing.md,
    minWidth: 170,
    backgroundColor: theme.card2,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.md,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  callMenuItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 2, paddingHorizontal: spacing.md, paddingVertical: spacing.md - 2 },
  callMenuDivider: { borderTopWidth: 1, borderTopColor: theme.border },
  callMenuText: { color: theme.text, fontSize: 15, fontWeight: '600' },
  headerCenter: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  headerAvatar: { marginHorizontal: spacing.sm },
  headerText: { flex: 1, marginRight: spacing.sm },
  headerTitle: { color: theme.text, fontSize: 16, fontWeight: '700' },
  headerSubtitle: { color: theme.textMuted, fontSize: 11, marginTop: 1 },

  tabBar: {
    paddingHorizontal: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: theme.border,
  },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: spacing.sm + 4,
    paddingVertical: spacing.sm + 2,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabActive: { borderBottomColor: theme.accentGreen },
  tabText: { color: theme.textMuted, fontSize: 12, fontWeight: '600' },
  tabTextActive: { color: theme.accentGreen },

  flex: { flex: 1 },
  hitSlop: { top: 10, bottom: 10, left: 10, right: 10 },

  // "Let AI plan this trip", above an empty Itinerary tab. The Splix Suggest
  // card's colours on a single row.
  aiNudge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    marginTop: spacing.md,
    backgroundColor: theme.raised,
    borderWidth: 1,
    borderColor: 'rgba(0,196,208,0.35)',
    borderRadius: radius.md,
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.md,
  },
  aiNudgeBadge: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: theme.accentFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  aiNudgeText: { flex: 1, color: theme.text, fontSize: 13, fontWeight: '600' },
  aiNudgeChip: {
    backgroundColor: theme.accentFill,
    borderRadius: radius.sm,
    paddingVertical: 6,
    paddingHorizontal: spacing.md,
  },
  aiNudgeChipText: { color: '#04121C', fontSize: 13, fontWeight: '700' },

  split: { flex: 1, flexDirection: 'row' },
  chatPane: { flex: 1 },
  paneDivider: { width: 1, backgroundColor: theme.border },
  sidePane: { flex: 1 },
  fabWrap: { position: 'absolute', right: spacing.lg, bottom: spacing.xl, alignItems: 'flex-end' },
  // Light popup card, per the "+" menu mockup.
  actionMenu: {
    backgroundColor: '#F7FAF9',
    borderRadius: radius.lg + 6,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.xs,
    marginBottom: spacing.sm,
    minWidth: 190,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 10,
  },
  actionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 2,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 3,
  },
  actionItemBorder: { borderTopWidth: 1, borderTopColor: 'rgba(11,17,22,0.06)' },
  actionIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionText: { color: '#0B1116', fontSize: 14, fontWeight: '600' },
  fab: { borderRadius: 28 },
  fabInner: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default GroupChatScreen;
