import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Pressable,
  Keyboard,
  Linking,
  StyleSheet,
  BackHandler,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ChatMessage, { USER_TYPES } from '../../components/ChatMessage';
import TypingDots from '../../components/TypingDots';
import { avatarColor } from '../../components/Avatar';
import useKeyboardVisible from '../../hooks/useKeyboardVisible';
import useKeyboardLift from '../../hooks/useKeyboardLift';
import { radius, spacing, useStyles, useTheme } from '../../theme';
import { formatDayDivider } from '../../utils/format';
import ImageViewer from '../../components/ImageViewer';
import AppAlert from '../../components/AppAlert';
import {
  absoluteUrl,
  canUseVoiceNotes,
  messageSnippet,
  pickChatDocuments,
  pickChatPhotos,
  PickerPermissionError,
} from '../../utils/attachments';
import { savePhotoToGallery, SavePermissionError } from '../../utils/saveToGallery';
import { loadSavedFileIds, saveFileToPhone, SaveCancelledError } from '../../utils/saveToPhone';
import { copyText } from '../../utils/clipboard';
import SwipeToReply from '../../components/SwipeToReply';
import MessageActionsSheet from '../../components/MessageActionsSheet';
import ReactionsSheet from '../../components/ReactionsSheet';
import ReactionPickerSheet from '../../components/ReactionPickerSheet';
import MessageInfoSheet from '../../components/MessageInfoSheet';
import { reactToMessage } from '../../api/chat.api';
import { firstWebLink } from '../../utils/links';
import EmojiPanel from '../../components/EmojiPanel';
import { gifMessageText } from '../../utils/gif';

// Needs the expo-audio native module, which older installed builds don't have.
const VoiceRecorderBar = canUseVoiceNotes()
  ? require('../../components/VoiceRecorderBar').default
  : null;

const ATTACH_OPTIONS = [
  { key: 'photos', icon: 'images-outline', tint: '#2DD4BF', label: 'Photos', pick: pickChatPhotos },
  {
    key: 'document',
    icon: 'document-text-outline',
    tint: '#4A7DF7',
    label: 'Document',
    pick: pickChatDocuments,
  },
];

// Height of the composer bar above its bottom padding: 10 top padding + 42 controls.
// The parent uses it to float its "+" button just above the bar.
export const COMPOSER_HEIGHT = 52;
export const composerBottomPadding = (insets) => Math.max(insets.bottom, spacing.sm + 4);

// iOS keeps KeyboardAvoidingView; Android lifts the bar itself (see useKeyboardLift).
const IS_IOS = Platform.OS === 'ios';
const Root = IS_IOS ? KeyboardAvoidingView : View;

// How far up (px) the reader has to be before the "jump to latest" button shows.
const JUMP_BUTTON_AFTER = 400;

// How many older pages to load looking for a quoted message before giving up.
const MAX_PAGES_TO_FIND = 6;

/**
 * Chat feed + composer. The suggest banner is driven by the parent so the
 * detected task can be handed straight to the New Task sheet.
 *
 * The feed is an inverted list: index 0 is the newest message, pinned to the
 * bottom. That makes the chat open on the latest message with no scrolling,
 * new messages slide in at the bottom on their own, and older pages load when
 * the reader reaches the top.
 */
const ChatTab = ({
  // For reactions and Message info, which the chat sends itself.
  groupId,
  // (message) a message changed here (a reaction): the parent swaps it in.
  onReplaceMessage,
  onTellDaizo,
  messages,
  loading,
  loadingOlder = false,
  onLoadOlder,
  onOpenCamera,
  // True while the parent's floating "+" sits over the feed's bottom-right corner.
  fabVisible = false,
  onEmojiOpenChange,
  currentUserId,
  suggestion,
  onDismissSuggestion,
  onAddSuggestionToTasks,
  onRemindSuggestion,
  // (text, replyTo): replyTo is the message being answered, or null.
  onSend,
  // (file, { durationMs, replyTo }) for a picked photo or document, or a recorded voice note.
  onSendAttachment,
  // "Delete for everyone" on one of my own messages; the parent confirms nothing, we do.
  onDeleteMessage,
  onTyping,
  typingUsers = [],
  // Taps on activity cards: each opens what its card is about.
  onOpenExpense,
  onOpenTask,
  onOpenReminders,
  onOpenStay,
  onOpenAttraction,
  onOpenMedia,
  // The admin turned off chat and this member isn't an admin: a note
  // stands where the composer was.
  chatLocked = false,
  // (sender) a tap on someone's photo or name in the chat.
  onOpenMember,
}) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  const [unseen, setUnseen] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [viewing, setViewing] = useState(null);
  const [savingImage, setSavingImage] = useState(false);
  // The message being answered (shown above the composer) and the one whose
  // long-press sheet is open.
  const [replyingTo, setReplyingTo] = useState(null);
  const [actionsFor, setActionsFor] = useState(null);
  // The link held to open that sheet, if it was a link ({ kind, text, href }).
  const [actionsLink, setActionsLink] = useState(null);
  // The message whose reactions sheet / emoji picker / Message info is open.
  const [reactionsFor, setReactionsFor] = useState(null);
  const [pickReactionFor, setPickReactionFor] = useState(null);
  const [infoFor, setInfoFor] = useState(null);
  // Voice notes and documents already copied to this phone / downloading now.
  const [savedFileIds, setSavedFileIds] = useState(() => new Set());
  const [savingFileIds, setSavingFileIds] = useState(() => new Set());
  const listRef = useRef(null);
  const inputRef = useRef(null);
  // Emoji picker in place of the keyboard, the same height as the keyboard
  // was (a sensible default before it has been seen).
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [emojiHeight, setEmojiHeight] = useState(290);
  const selectionRef = useRef(null);
  // While the GIF search box has the keyboard, the picker stays open (shorter).
  const [gifSearching, setGifSearching] = useState(false);
  const gifSearchingRef = useRef(false);
  // Set at once (not on the next render): the keyboard's "will show" event
  // arrives before React has re-rendered with the new state.
  const onGifSearchFocus = useCallback((focused) => {
    gifSearchingRef.current = focused;
    setGifSearching(focused);
  }, []);
  useEffect(() => {
    onEmojiOpenChange?.(emojiOpen);
    if (!emojiOpen) {
      gifSearchingRef.current = false;
      setGifSearching(false);
    }
  }, [emojiOpen, onEmojiOpenChange]);
  // Where this tab starts on screen, so the keyboard lifts the composer by
  // exactly the part it covers on every iPhone (and with banners showing).
  const frameRef = useRef(null);
  const [kbOffset, setKbOffset] = useState(0);
  const measureTop = useCallback(() => {
    frameRef.current?.measureInWindow?.((x, y) => {
      if (typeof y === 'number' && !Number.isNaN(y)) setKbOffset((old) => (Math.abs(old - y) > 0.5 ? y : old));
    });
  }, []);

  useEffect(() => {
    const event = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const sub = Keyboard.addListener(event, (e) => {
      measureTop();
      if (gifSearchingRef.current) return;
      const h = e?.endCoordinates?.height;
      if (h > 150) setEmojiHeight(Math.round(h - (Platform.OS === 'ios' ? insetsBottomRef.current : 0)));
      setEmojiOpen(false);
      measureTop();
    });
    return () => sub.remove();
  }, [measureTop]);

  // Like the keyboard: a tap on the messages closes the emoji panel (a drag to
  // scroll them does not), and so does the phone's Back button.
  const tapStart = useRef(null);
  const closeEmojiOnTap = {
    onTouchStart: (e) => {
      const { pageX, pageY } = e.nativeEvent;
      tapStart.current = { x: pageX, y: pageY, at: Date.now() };
    },
    onTouchEnd: (e) => {
      const start = tapStart.current;
      tapStart.current = null;
      if (!start || !emojiOpen) return;
      const moved = Math.abs(e.nativeEvent.pageX - start.x) + Math.abs(e.nativeEvent.pageY - start.y);
      if (moved < 12 && Date.now() - start.at < 500) setEmojiOpen(false);
    },
  };
  useEffect(() => {
    if (!emojiOpen) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setEmojiOpen(false);
      return true;
    });
    return () => sub.remove();
  }, [emojiOpen]);

  const toggleEmoji = () => {
    if (emojiOpen) {
      setEmojiOpen(false);
      inputRef.current?.focus();
    } else {
      setAttachOpen(false);
      Keyboard.dismiss();
      setEmojiOpen(true);
    }
  };

  // A GIF goes out at once as its own message, like WhatsApp.
  const sendGif = async (gif) => {
    if (sending) return;
    onGifSearchFocus(false);
    Keyboard.dismiss();
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
    try {
      await onSend(gifMessageText(gif), takeReply());
    } catch {
      // onSend reports its own errors.
    }
  };

  // Put the emoji where the cursor is (or at the end).
  const insertEmoji = (emoji) => {
    setDraft((old) => {
      const sel = selectionRef.current;
      const at = sel && sel.start <= old.length ? sel.start : old.length;
      const end = sel && sel.end <= old.length ? sel.end : at;
      const next = old.slice(0, at) + emoji + old.slice(end);
      selectionRef.current = { start: at + emoji.length, end: at + emoji.length };
      onTyping?.(next.trim().length > 0);
      return next;
    });
  };

  // Deletes the character (or whole emoji) before the cursor.
  const backspace = () => {
    setDraft((old) => {
      const sel = selectionRef.current;
      const at = sel && sel.start <= old.length ? sel.start : old.length;
      const end = sel && sel.end <= old.length ? sel.end : at;
      if (end > at) {
        selectionRef.current = { start: at, end: at };
        return old.slice(0, at) + old.slice(end);
      }
      if (at === 0) return old;
      const before = Array.from(old.slice(0, at));
      const last = before.pop() ?? '';
      // Drop a trailing variation selector together with its emoji.
      if (last === '\uFE0F' && before.length) before.pop();
      const head = before.join('');
      selectionRef.current = { start: head.length, end: head.length };
      return head + old.slice(at);
    });
  };

  useEffect(() => {
    let active = true;
    loadSavedFileIds().then((ids) => active && setSavedFileIds(ids));
    return () => {
      active = false;
    };
  }, []);

  // Takes the pending reply, clearing the bar: whatever is sent next carries it.
  const takeReply = () => {
    const reply = replyingTo;
    setReplyingTo(null);
    return reply;
  };

  const startReply = useCallback((message) => {
    setReplyingTo(message);
    inputRef.current?.focus();
  }, []);
  const insets = useSafeAreaInsets();
  const insetsBottomRef = useRef(insets.bottom);
  insetsBottomRef.current = insets.bottom;
  const keyboardVisible = useKeyboardVisible();
  const { lift, ref: liftRef } = useKeyboardLift();

  // Newest first, with each day's divider placed after that day's messages so
  // the inverted list draws it above them.
  const rows = useMemo(() => {
    const out = [];
    let lastDay = null;
    for (const message of messages) {
      const day = new Date(message.createdAt).toDateString();
      if (day !== lastDay) {
        out.push({ _id: `divider-${day}`, divider: formatDayDivider(message.createdAt) });
        lastDay = day;
      }
      out.push(message);
    }
    return out.reverse();
  }, [messages]);

  // Every photo in the chat so far, oldest first, so the full-screen viewer
  // can swipe from one to the next. A photo still uploading, or deleted, is
  // left out; tapping one that is not in the list opens it on its own.
  const photoMessages = useMemo(
    () => messages.filter((m) => m.type === 'image' && !m.deletedAt && !m.pending && m.attachment?.url),
    [messages]
  );
  const viewerImages = useMemo(() => {
    const toImage = (m) => ({
      key: m._id,
      uri: absoluteUrl(m.attachment?.url),
      title: m.sender?._id === currentUserId ? 'You' : m.sender?.name,
      caption: m.text,
    });
    const at = viewing ? photoMessages.findIndex((m) => m._id === viewing._id) : -1;
    if (viewing && at < 0) return { list: [toImage(viewing)], messages: [viewing], index: 0 };
    return { list: photoMessages.map(toImage), messages: photoMessages, index: at };
  }, [photoMessages, viewing, currentUserId]);

  // A message that arrives while the reader is scrolled up lights the jump button.
  const newestId = messages.length ? messages[messages.length - 1]._id : null;
  const awayRef = useRef(false);
  useEffect(() => {
    if (awayRef.current && newestId) setUnseen(true);
  }, [newestId]);

  const jumpToLatest = useCallback(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
    setUnseen(false);
  }, []);

  // Tapping the quote above a reply: scroll to the message it answers and tint
  // it for a moment. If that message is further back than what is loaded, older
  // pages are pulled in until it turns up.
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const loadOlderRef = useRef(onLoadOlder);
  loadOlderRef.current = onLoadOlder;
  const [highlightId, setHighlightId] = useState(null);
  const highlightTimer = useRef(null);
  const jumping = useRef(false);
  useEffect(() => () => clearTimeout(highlightTimer.current), []);

  const jumpToMessage = useCallback(async (messageId) => {
    if (!messageId || jumping.current) return;
    jumping.current = true;
    try {
      let index = rowsRef.current.findIndex((row) => row._id === messageId);
      for (let page = 0; index < 0 && page < MAX_PAGES_TO_FIND; page += 1) {
        const before = rowsRef.current.length;
        // eslint-disable-next-line no-await-in-loop
        await loadOlderRef.current?.();
        // Give the new page a moment to reach the list.
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => setTimeout(resolve, 120));
        if (rowsRef.current.length === before) break; // nothing older left
        index = rowsRef.current.findIndex((row) => row._id === messageId);
      }
      if (index < 0) {
        AppAlert.alert('Message not found', 'The original message is too far back to show.');
        return;
      }
      listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true });
      setHighlightId(messageId);
      clearTimeout(highlightTimer.current);
      highlightTimer.current = setTimeout(() => setHighlightId(null), 1800);
    } finally {
      jumping.current = false;
    }
  }, []);

  // Rows vary in height, so a far-off index may not be measured yet: scroll to
  // roughly the right place, then try again once those rows have rendered.
  const onScrollToIndexFailed = useCallback(({ index, averageItemLength }) => {
    listRef.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
    setTimeout(
      () => listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true }),
      150
    );
  }, []);

  const onScroll = useCallback((event) => {
    const away = event.nativeEvent.contentOffset.y > JUMP_BUTTON_AFTER;
    if (away === awayRef.current) return;
    awayRef.current = away;
    setAwayFromLatest(away);
    if (!away) setUnseen(false);
  }, []);

  const submit = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    onTyping?.(false);
    setSending(true);
    setDraft('');
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
    try {
      await onSend(text, takeReply());
    } finally {
      setSending(false);
    }
  };

  // Attach menu: open the chosen picker and send whatever comes back, one
  // message per file, the way WhatsApp does.
  const attach = async (option) => {
    setAttachOpen(false);
    try {
      const { files, skipped } = await option.pick();
      if (skipped) AppAlert.alert('Some files skipped', 'Files over 10MB were left out.');
      if (!files.length) return;
      listRef.current?.scrollToOffset({ offset: 0, animated: false });
      // Of several files, the first one is the reply.
      const replyTo = takeReply();
      files.forEach((file, index) => onSendAttachment?.(file, { replyTo: index === 0 ? replyTo : null }));
    } catch (err) {
      AppAlert.alert(
        err instanceof PickerPermissionError ? 'Permission needed' : 'Could not attach',
        err.message
      );
    }
  };

  const startRecording = () => {
    if (!VoiceRecorderBar) {
      AppAlert.alert('Update needed', 'Install the latest build of Daizo to send voice notes.');
      return;
    }
    setAttachOpen(false);
    Keyboard.dismiss();
    setRecording(true);
  };

  const sendVoiceNote = ({ durationMs, ...file }) => {
    setRecording(false);
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
    onSendAttachment?.(file, { durationMs, replyTo: takeReply() });
  };

  const openFile = useCallback((message) => {
    const url = absoluteUrl(message.attachment?.url);
    if (url) Linking.openURL(url).catch((err) => AppAlert.alert('Could not open file', err.message));
  }, []);

  // Voice notes and documents: keep a copy on the phone (see saveToPhone).
  const saveFile = useCallback(async (message) => {
    const url = absoluteUrl(message.attachment?.url);
    if (!url) return;
    setSavingFileIds((prev) => new Set(prev).add(message._id));
    try {
      await saveFileToPhone(message._id, url, message.attachment);
      setSavedFileIds((prev) => new Set(prev).add(message._id));
    } catch (err) {
      if (!(err instanceof SaveCancelledError)) AppAlert.alert('Could not save file', err.message);
    } finally {
      setSavingFileIds((prev) => {
        const next = new Set(prev);
        next.delete(message._id);
        return next;
      });
    }
  }, []);

  // A photo from the chat into the phone's own gallery: from the full-screen
  // viewer's download button, or straight from the long-press sheet.
  const saveImage = async (message) => {
    const uri = absoluteUrl(message?.attachment?.url);
    if (!uri) return;
    setSavingImage(true);
    try {
      await savePhotoToGallery(message._id, uri);
      setViewing(null);
      AppAlert.alert('Photo saved', 'It is in your phone’s gallery now.');
    } catch (err) {
      setViewing(null);
      if (err instanceof SavePermissionError) {
        AppAlert.alert(
          'Allow photo access',
          'Daizo needs permission to add photos to your gallery.',
          err.canAskAgain
            ? [{ text: 'OK' }]
            : [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Open Settings', onPress: () => Linking.openSettings() },
              ]
        );
      } else {
        AppAlert.alert('Could not save photo', err.message);
      }
    } finally {
      setSavingImage(false);
    }
  };

  const confirmDelete = (message) =>
    AppAlert.alert('Delete message?', 'It will be removed for everyone in the group.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete for everyone', style: 'destructive', onPress: () => onDeleteMessage?.(message) },
    ]);

  // Holding a message, or one of its links: the sheet opens for it.
  const openActions = useCallback((message, link) => {
    setActionsLink(link ?? null);
    setActionsFor(message);
  }, []);

  // My reaction on a message: set, replaced, or (emoji null) taken away. The
  // server tells the other phones; this one swaps in the answer straight away.
  const react = async (message, emoji) => {
    if (!message || !groupId) return;
    try {
      const updated = await reactToMessage(groupId, message._id, emoji);
      if (updated) onReplaceMessage?.(updated);
    } catch (err) {
      AppAlert.alert('Could not react', err.message);
    }
  };

  const myReactionOn = (message) =>
    message?.reactions?.find((r) => (r.user?._id ?? r.user) === currentUserId)?.emoji ?? null;

  // What the long-press sheet offers for a message.
  const actionsOf = (message) => {
    if (!message) return [];
    const mine = message.sender?._id === currentUserId;
    const isFile = message.type === 'audio' || message.type === 'file';
    const sent = !message.pending && !message.deletedAt;
    // The link that was held, or else the message's first web link.
    const link = actionsLink ?? (message.type === 'text' ? firstWebLink(message.text) : null);
    const copyLabel = { web: 'Copy link', email: 'Copy email address', phone: 'Copy phone number' };
    return [
      !chatLocked && { key: 'reply', icon: 'arrow-undo-outline', label: 'Reply', onPress: () => startReply(message) },
      link && {
        key: 'copy-link',
        icon: 'link-outline',
        label: copyLabel[link.kind] ?? 'Copy link',
        onPress: () => copyText(link.text),
      },
      message.text && {
        key: 'copy',
        icon: 'copy-outline',
        label: 'Copy',
        onPress: () => copyText(message.text),
      },
      message.type === 'image' && {
        key: 'save-image',
        icon: 'download-outline',
        label: 'Save to phone gallery',
        onPress: () => saveImage(message),
      },
      isFile &&
        !savedFileIds.has(message._id) && {
          key: 'save-file',
          icon: 'download-outline',
          label: 'Save to phone',
          onPress: () => saveFile(message),
        },
      mine &&
        sent && {
          key: 'info',
          icon: 'information-circle-outline',
          label: 'Info',
          onPress: () => setInfoFor(message),
        },
      mine && {
        key: 'delete',
        icon: 'trash-outline',
        label: 'Delete',
        destructive: true,
        onPress: () => confirmDelete(message),
      },
    ].filter(Boolean);
  };

  // The reaction row on the sheet: for what people wrote, once it has been sent.
  const reactionsOf = (message) =>
    message && USER_TYPES.includes(message.type) && !message.pending && !message.deletedAt && groupId
      ? {
          mine: myReactionOn(message),
          onPick: (emoji) => react(message, emoji),
          onMore: () => setPickReactionFor(message),
        }
      : null;

  // The parent passes fresh closures every render; routing them through a ref
  // keeps renderRow stable so memoised rows don't all re-render per message.
  const handlers = useRef({});
  handlers.current = {
    onOpenExpense,
    onOpenTask,
    onOpenReminders,
    onOpenStay,
    onOpenAttraction,
    onOpenMedia,
  };
  const openExpense = useCallback((...args) => handlers.current.onOpenExpense?.(...args), []);
  const openTask = useCallback((...args) => handlers.current.onOpenTask?.(...args), []);
  const openReminders = useCallback((...args) => handlers.current.onOpenReminders?.(...args), []);
  const openStay = useCallback((...args) => handlers.current.onOpenStay?.(...args), []);
  const openAttraction = useCallback((...args) => handlers.current.onOpenAttraction?.(...args), []);
  const openMedia = useCallback((...args) => handlers.current.onOpenMedia?.(...args), []);

  const renderRow = useCallback(
    ({ item }) => {
      if (item.divider) {
        return (
          <View style={styles.dividerRow}>
            <View style={styles.dividerLine} />
            <Text style={styles.dividerText}>{item.divider}</Text>
            <View style={styles.dividerLine} />
          </View>
        );
      }
      const row = (
        <ChatMessage
          message={item}
          currentUserId={currentUserId}
          saved={savedFileIds.has(item._id)}
          saving={savingFileIds.has(item._id)}
          onOpenExpense={openExpense}
          onOpenTask={openTask}
          onOpenReminders={openReminders}
          onOpenStay={openStay}
          onOpenAttraction={openAttraction}
          onOpenMedia={openMedia}
          onOpenImage={setViewing}
          onOpenFile={openFile}
          onSaveFile={saveFile}
          onLongPress={openActions}
          onOpenReactions={setReactionsFor}
          onOpenQuote={jumpToMessage}
          highlighted={highlightId === item._id}
          onOpenMember={onOpenMember}
        />
      );
      // Only what people wrote can be answered: not cards, system lines,
      // deleted messages or uploads still on their way.
      const canReply = USER_TYPES.includes(item.type) && !item.pending && !item.deletedAt;
      return canReply ? <SwipeToReply onReply={() => startReply(item)}>{row}</SwipeToReply> : row;
    },
    [
      currentUserId,
      openExpense,
      openTask,
      openReminders,
      openStay,
      openAttraction,
      openMedia,
      openFile,
      saveFile,
      startReply,
      jumpToMessage,
      highlightId,
      savedFileIds,
      savingFileIds,
      openActions,
      onOpenMember,
    ]
  );

  return (
    <View ref={frameRef} style={styles.flex} onLayout={measureTop} collapsable={false}>
    <Root
      style={[styles.flex, !IS_IOS && { paddingBottom: lift }]}
      {...(IS_IOS ? { behavior: 'padding', keyboardVerticalOffset: kbOffset } : { ref: liftRef })}
    >
      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={theme.accentGreen} />
        </View>
      ) : rows.length === 0 ? (
        <View style={styles.flex} {...closeEmojiOnTap}>
          <Text style={styles.empty}>No messages yet — say hello to your group.</Text>
        </View>
      ) : (
        <View style={styles.flex} {...closeEmojiOnTap}>
          <FlatList
            ref={listRef}
            data={rows}
            inverted
            keyExtractor={keyOf}
            renderItem={renderRow}
            // Inverted, so paddingTop is the gap under the newest message: enough
            // to keep it clear of the floating button.
            contentContainerStyle={[styles.list, fabVisible && !keyboardVisible && !emojiOpen && styles.listUnderFab]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            onScroll={onScroll}
            onScrollToIndexFailed={onScrollToIndexFailed}
            scrollEventThrottle={64}
            onEndReached={onLoadOlder}
            onEndReachedThreshold={0.4}
            // Keeps the reader's place when messages arrive or older ones load,
            // and follows new messages when they're already near the bottom.
            maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 120 }}
            initialNumToRender={14}
            maxToRenderPerBatch={10}
            windowSize={9}
            removeClippedSubviews={Platform.OS === 'android'}
            ListFooterComponent={
              loadingOlder ? <ActivityIndicator color={theme.accentGreen} style={styles.older} /> : null
            }
          />

          {awayFromLatest && (
            <TouchableOpacity
              style={[styles.jump, fabVisible && !keyboardVisible && !emojiOpen && styles.jumpAboveFab]}
              activeOpacity={0.85}
              onPress={jumpToLatest}
            >
              <Ionicons name="chevron-down" size={18} color={theme.text} />
              {unseen && <View style={styles.jumpDot} />}
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* Steps aside while the keyboard is up: in the little room left above
          it, the card would push the chat, and the message being written, out
          of sight. It is back as soon as the keyboard closes. */}
      {suggestion && !keyboardVisible && (
        <View style={styles.suggest}>
          <View style={styles.suggestHeader}>
            <View style={styles.suggestBadge}>
              <Ionicons name="sparkles" size={11} color="#04121C" />
            </View>
            <Text style={styles.suggestTitle}>SPLIX SUGGEST</Text>
            <TouchableOpacity onPress={onDismissSuggestion} hitSlop={styles.hitSlop}>
              <Ionicons name="close" size={16} color={theme.textMuted} />
            </TouchableOpacity>
          </View>

          <Text style={styles.suggestBody}>
            Looks like a task was mentioned — “
            <Text style={styles.suggestQuote}>{suggestion.title}</Text>”
          </Text>

          <View style={styles.suggestActions}>
            <TouchableOpacity
              style={styles.suggestPrimary}
              activeOpacity={0.85}
              onPress={onAddSuggestionToTasks}
            >
              <Ionicons name="checkbox-outline" size={15} color="#04241A" />
              <Text style={styles.suggestPrimaryText}>Add to Tasks</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.suggestSecondary}
              activeOpacity={0.85}
              onPress={onRemindSuggestion}
            >
              <Ionicons name="alarm-outline" size={15} color={theme.text} />
              <Text style={styles.suggestSecondaryText}>Remind</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {typingUsers.length > 0 && (
        <TypingDots
          style={styles.typing}
          label={typingLabel(typingUsers)}
          labelColor={typingUsers.length === 1 ? avatarColor(typingUsers[0]) : undefined}
        />
      )}

      {/* Tapping anywhere outside the attach menu closes it. Drawn before the
          menu and composer so those stay on top and keep their own touches. */}
      {attachOpen && !chatLocked && (
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setAttachOpen(false)} />
      )}

      {attachOpen && !chatLocked && (
        <View style={styles.attachMenu}>
          {ATTACH_OPTIONS.map((option) => (
            <TouchableOpacity
              key={option.key}
              style={styles.attachItem}
              activeOpacity={0.8}
              onPress={() => attach(option)}
            >
              <View style={[styles.attachIcon, { backgroundColor: `${option.tint}26` }]}>
                <Ionicons name={option.icon} size={20} color={theme.ink(option.tint)} />
              </View>
              <Text style={styles.attachLabel}>{option.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {/* The message being answered; whatever is sent next (text, file or
          voice note) goes out as a reply to it. */}
      {replyingTo && !chatLocked && (
        <View style={styles.replyBar}>
          <Ionicons name="arrow-undo" size={15} color={theme.accentGreen} />
          <View style={styles.replyBody}>
            <Text style={styles.replyName} numberOfLines={1}>
              Replying to{' '}
              {replyingTo.sender?._id === currentUserId ? 'yourself' : replyingTo.sender?.name}
            </Text>
            <Text style={styles.replyText} numberOfLines={1}>
              {messageSnippet(replyingTo)}
            </Text>
          </View>
          <TouchableOpacity onPress={() => setReplyingTo(null)} hitSlop={styles.hitSlop}>
            <Ionicons name="close" size={17} color={theme.textMuted} />
          </TouchableOpacity>
        </View>
      )}

      {/* Clear the gesture bar when resting at the bottom; sit tight on the keyboard otherwise. */}
      {chatLocked ? (
        <View style={[styles.lockedBar, { paddingBottom: composerBottomPadding(insets) }]}>
          <Ionicons name="lock-closed-outline" size={15} color={theme.textMuted} />
          <Text style={styles.lockedText}>Only admins can send messages</Text>
        </View>
      ) : recording ? (
        <VoiceRecorderBar
          style={{ paddingBottom: composerBottomPadding(insets) }}
          onSend={sendVoiceNote}
          onCancel={() => setRecording(false)}
        />
      ) : (
      <View
        style={[
          styles.composer,
          { paddingBottom: keyboardVisible || emojiOpen ? spacing.sm + 2 : composerBottomPadding(insets) },
        ]}
      >
        <TouchableOpacity
          style={[styles.iconButton, attachOpen && styles.iconButtonActive]}
          activeOpacity={0.7}
          onPress={() => {
            setEmojiOpen(false);
            setAttachOpen((open) => !open);
          }}
        >
          <Ionicons
            name={attachOpen ? 'close' : 'attach'}
            size={20}
            color={attachOpen ? theme.accentGreen : theme.textMuted}
          />
        </TouchableOpacity>

        <View style={styles.inputWrap}>
          <TextInput
            ref={inputRef}
            style={styles.input}
            value={draft}
            onChangeText={(value) => {
              setDraft(value);
              onTyping?.(value.trim().length > 0);
            }}
            onSelectionChange={(e) => {
              selectionRef.current = e.nativeEvent.selection;
            }}
            onFocus={() => setEmojiOpen(false)}
            placeholder="Message"
            placeholderTextColor={theme.textMuted}
            multiline
            scrollEnabled
            onSubmitEditing={submit}
          />
          <TouchableOpacity
            onPress={toggleEmoji}
            hitSlop={styles.hitSlop}
            activeOpacity={0.7}
            accessibilityLabel={emojiOpen ? 'Show keyboard' : 'Emoji'}
            style={styles.emojiButton}
          >
            <Ionicons
              name={emojiOpen ? 'keypad-outline' : 'happy-outline'}
              size={21}
              color={emojiOpen ? theme.accentGreen : theme.textMuted}
            />
          </TouchableOpacity>
        </View>

        {draft.trim() ? (
          <TouchableOpacity style={styles.sendButton} onPress={submit} activeOpacity={0.85}>
            <Ionicons name="send" size={17} color="#04241A" />
          </TouchableOpacity>
        ) : (
          // Empty box: the same spot records a voice note (like WhatsApp).
          // Tell Daizo lives in the header now; the camera upload is in the + menu.
          <TouchableOpacity
            style={styles.micButton}
            activeOpacity={0.7}
            onPress={startRecording}
            accessibilityLabel="Record a voice note"
          >
            <Ionicons name="mic-outline" size={20} color={theme.text} />
          </TouchableOpacity>
        )}
      </View>
      )}

      {emojiOpen && !recording && !chatLocked ? (
        <View style={{ paddingBottom: keyboardVisible ? 0 : insets.bottom, backgroundColor: theme.composer }}>
          <EmojiPanel
            height={gifSearching && keyboardVisible ? 210 : emojiHeight}
            onPick={insertEmoji}
            onBackspace={backspace}
            onPickGif={sendGif}
            onGifSearchFocus={onGifSearchFocus}
          />
        </View>
      ) : null}

      <ImageViewer
        images={viewerImages.list}
        index={viewing ? viewerImages.index : null}
        onIndexChange={(i) => viewerImages.messages[i] && setViewing(viewerImages.messages[i])}
        onClose={() => setViewing(null)}
        onSave={() => saveImage(viewing)}
        saving={savingImage}
      />

      <MessageActionsSheet
        visible={Boolean(actionsFor)}
        preview={actionsLink ? actionsLink.text : messageSnippet(actionsFor)}
        actions={actionsOf(actionsFor)}
        reactions={reactionsOf(actionsFor)}
        onClose={() => setActionsFor(null)}
      />

      <ReactionPickerSheet
        visible={Boolean(pickReactionFor)}
        onPick={(emoji) => react(pickReactionFor, emoji)}
        onClose={() => setPickReactionFor(null)}
      />

      <ReactionsSheet
        visible={Boolean(reactionsFor)}
        // The newest copy of it, so a reaction taken away here leaves the sheet.
        message={reactionsFor && (messages.find((m) => m._id === reactionsFor._id) ?? reactionsFor)}
        currentUserId={currentUserId}
        onRemoveMine={() => react(reactionsFor, null)}
        onClose={() => setReactionsFor(null)}
      />

      <MessageInfoSheet
        visible={Boolean(infoFor)}
        groupId={groupId}
        message={infoFor}
        onClose={() => setInfoFor(null)}
      />
    </Root>
    </View>
  );
};

const keyOf = (item) => item._id;

// "Alex" / "Alex & Sam" / "Alex, Sam & 2 others"
const typingLabel = (names) => {
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  const others = names.length - 2;
  return `${names[0]}, ${names[1]} & ${others} other${others === 1 ? '' : 's'}`;
};

const makeStyles = (theme) => StyleSheet.create({
    lockedBar: { minHeight: COMPOSER_HEIGHT, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingTop: spacing.sm, backgroundColor: theme.composer },
    lockedText: { color: theme.textMuted, fontSize: 14, fontWeight: '600' },
  flex: { flex: 1 },
  listUnderFab: { paddingTop: 76 },
  older: { paddingVertical: spacing.md },
  jump: {
    position: 'absolute',
    right: spacing.md,
    bottom: spacing.sm,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: theme.card2,
    borderWidth: 1,
    borderColor: theme.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  jumpAboveFab: { bottom: 84, right: spacing.lg + 9 },
  jumpDot: {
    position: 'absolute',
    top: 2,
    right: 2,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: theme.accentFill,
    borderWidth: 2,
    borderColor: theme.card2,
  },
  hitSlop: { top: 10, bottom: 10, left: 10, right: 10 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.md },
  empty: { color: theme.textMuted, fontSize: 13, textAlign: 'center', marginTop: spacing.xl },
  typing: { marginLeft: spacing.md, marginBottom: spacing.sm },

  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginVertical: spacing.md,
  },
  dividerLine: { flex: 1, height: 1, backgroundColor: theme.border },
  dividerText: { color: theme.textMuted, fontSize: 10, fontWeight: '700', letterSpacing: 0.8 },

  suggest: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
    backgroundColor: theme.raised,
    borderWidth: 1,
    borderColor: 'rgba(0,196,208,0.35)',
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  suggestHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  suggestBadge: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: theme.accentFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  suggestTitle: {
    flex: 1,
    color: theme.accentGreen,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.9,
  },
  suggestBody: { color: theme.textMuted, fontSize: 12, lineHeight: 18, marginTop: spacing.sm },
  suggestQuote: { color: theme.text, fontWeight: '700' },
  suggestActions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  suggestPrimary: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: theme.accentFill,
    borderRadius: radius.md,
    paddingVertical: spacing.sm + 2,
  },
  suggestPrimaryText: { color: '#04241A', fontSize: 13, fontWeight: '700' },
  suggestSecondary: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
    borderRadius: radius.md,
    paddingVertical: spacing.sm + 2,
  },
  suggestSecondaryText: { color: theme.text, fontSize: 13, fontWeight: '600' },

  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: theme.border,
    backgroundColor: theme.composer,
  },
  tellDaizo: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  iconButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  replyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 2,
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
    backgroundColor: theme.card2,
    borderLeftWidth: 3,
    borderLeftColor: theme.accentGreen,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm + 4,
    paddingVertical: spacing.sm,
  },
  replyBody: { flex: 1 },
  replyName: { color: theme.accentGreen, fontSize: 11, fontWeight: '800' },
  replyText: { color: theme.textMuted, fontSize: 12, marginTop: 1 },
  iconButtonActive: { borderColor: theme.accentGreen },
  attachMenu: {
    flexDirection: 'row',
    gap: spacing.lg,
    alignSelf: 'flex-start',
    marginLeft: spacing.md,
    marginBottom: spacing.sm,
    backgroundColor: theme.card2,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  attachItem: { alignItems: 'center', gap: 6 },
  attachIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachLabel: { color: theme.text, fontSize: 11, fontWeight: '600' },
  inputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 22,
    minHeight: 44,
    paddingLeft: spacing.md + 2,
    paddingRight: spacing.sm + 2,
    paddingVertical: 6,
  },
  emojiButton: { paddingBottom: 5 },
  micButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Android adds its own text padding and baseline offset; zero them so the
  // text sits centred in the pill at one line and grows evenly after that.
  input: {
    flex: 1,
    color: theme.text,
    fontSize: 16,
    lineHeight: 21,
    // Grows with the text up to about six lines, then scrolls (like WhatsApp).
    maxHeight: 136,
    padding: 0,
    paddingVertical: 5,
    textAlignVertical: 'center',
    includeFontPadding: false,
  },
  sendButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.accentFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default ChatTab;
