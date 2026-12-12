import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Modal,
  Pressable,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Animated,
  Linking,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import {
  useAudioRecorder,
  useAudioRecorderState,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
} from 'expo-audio';
import { File } from 'expo-file-system';
import AppAlert, { AppAlertHost } from './AppAlert';
import { askByVoice, askByText, commitDraft, waitForAssistantJob } from '../api/assistant.api';
import { undoItineraryChange } from '../api/itinerary.api';
import ItineraryDraftCard from './ItineraryDraftCard';
import { syncReminderAlarms } from '../utils/reminderAlarms';
import { startTimer } from '../utils/taskTimer';
import { formatDateTime, rupees } from '../utils/format';
import { radius, spacing, useStyles, useTheme } from '../theme';
import useSheetDrag from '../hooks/useSheetDrag';

/**
 * "Tell Daizo" (Tell Daizo voice spec, Dec 2026). Opens listening; the
 * recording goes to the server, which sends back drafts ("Pay rent, for Aman,
 * Sun 10:00 AM"). Nothing is saved until "Set it". "Type instead" sends text.
 *
 * props: visible, onClose, group ({ _id, name } or null for Just me / Home),
 *        onDone(created, draft) after something was saved,
 *        focus ('itinerary' when opened from a trip's itinerary: the server
 *        reads the request as a change to the plan, and the examples match).
 *
 * Itinerary changes come back as one draft of kind "itinerary" (see
 * ItineraryDraftCard). When that draft asks something back, the next thing
 * said is sent with its draftId as followUpId so the server keeps context.
 */

const MAX_MS = 30000;
const MIN_MS = 600;
// Stops on its own once the speaker has gone quiet for this long (after
// they have said something), so there is no need to tap to finish.
const SILENCE_MS = 2000;
// Microphone level (dBFS) that counts as speech. Room noise sits well below.
const SPEECH_DB = -38;
const RECORDING_OPTIONS = { ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true };

const EXAMPLES = [
  '"Remind Aman about rent on Sunday at 10"',
  '"Add milk and eggs to the list"',
  '"I paid 450 for dinner"',
  '"Wake me up at 6 tomorrow"',
  '"25 minute timer to clean the kitchen"',
  '"What do I have today?"',
  '"Swap Panaji market for Burger Factory on day 1"',
];

const ITINERARY_EXAMPLES = [
  '"Add a day 3, a beach day and a casino at night"',
  '"Make day 2 lighter, we land late"',
  '"Change day 1 completely, a chill beach day"',
  '"Plan the whole trip again as a bachelor party"',
  '"Swap Panaji market for Burger Factory on day 1"',
  '"Any concert while we are there?"',
];

const KIND_ICON = {
  reminder: 'alarm-outline',
  task: 'checkbox-outline',
  list_items: 'cart-outline',
  expense: 'wallet-outline',
  timer: 'timer-outline',
};

// Shown when a request can't be done, as plain words.
const ITINERARY_ADMIN_ONLY = 'Only a group admin can change the itinerary.';

const discard = (uri) => {
  try {
    if (uri) new File(uri).delete();
  } catch {
    // The OS clears the cache anyway.
  }
};

// What a draft will do, one line each, under its title.
const detailsOf = (draft) => {
  const lines = [];
  if (draft.for?.length) lines.push(`For ${draft.for.map((p) => p.name).join(', ')}`);
  if (draft.remindAt) lines.push(formatDateTime(draft.remindAt));
  else if (draft.dueAt) lines.push(`Due ${formatDateTime(draft.dueAt)}`);
  if (draft.alarm) lines.push('Rings as an alarm');
  if (draft.repeat) lines.push(`Repeats ${draft.repeat}`);
  if (draft.kind === 'list_items' && draft.items?.length) {
    lines.push(draft.items.map((item) => (item.quantity ? `${item.title} (${item.quantity})` : item.title)).join(', '));
  }
  if (draft.kind === 'expense' && draft.amount != null) {
    const by = draft.paidBy?.name ? `paid by ${draft.paidBy.name}` : 'paid by you';
    lines.push(`${rupees(draft.amount)} ${by}${draft.split?.type === 'equal' ? ', split equally' : ''}`);
  }
  if (draft.kind === 'timer' && draft.minutes) lines.push(`${draft.minutes} min timer`);
  return lines;
};

const TellDaizoSheet = ({ visible, onClose, group = null, onDone, focus = null, isAdmin = null }) => {
  if (!visible) return null;
  return <Body onClose={onClose} group={group} onDone={onDone} focus={focus} isAdmin={isAdmin} />;
};

const Body = ({ onClose, group, onDone, focus, isAdmin }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const recorder = useAudioRecorder(RECORDING_OPTIONS);
  const recState = useAudioRecorderState(recorder, 200);
  // listening | thinking | result | typing | error
  const [phase, setPhase] = useState('listening');
  const drag = useSheetDrag({ visible: true, onClose });
  const [answer, setAnswer] = useState(null);
  const [error, setError] = useState(null);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(null);
  // A whole trip plan being researched: say it takes a moment.
  const [planning, setPlanning] = useState(false);
  // Only group admins can change a trip's itinerary. isAdmin false: say so
  // instead of offering Apply. adminRefused: the server said no anyway.
  const [adminRefused, setAdminRefused] = useState(false);
  const cannotEditItinerary = isAdmin === false || adminRefused;
  const [example, setExample] = useState(0);
  const pulse = useRef(new Animated.Value(1)).current;
  const alive = useRef(true);
  const groupId = group?._id ?? null;
  const examples = focus === 'itinerary' ? ITINERARY_EXAMPLES : EXAMPLES;
  // The itinerary draft the next request answers or refines, if any.
  const followUpId = useRef(null);
  const context = () => ({
    ...(focus ? { focus } : {}),
    ...(followUpId.current ? { followUpId: followUpId.current } : {}),
  });

  const startListening = async () => {
    setError(null);
    setAnswer(null);
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        AppAlert.alert(
          'Allow microphone access',
          'Daizo needs the microphone to hear what you want to add. You can also type instead.',
          permission.canAskAgain
            ? [{ text: 'OK' }]
            : [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Open Settings', onPress: () => Linking.openSettings() },
              ]
        );
        if (alive.current) setPhase('typing');
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      if (!alive.current) return;
      heardAt.current = null;
      finishing.current = false;
      recorder.record();
      setPhase('listening');
    } catch (err) {
      if (alive.current) {
        setError(err.message);
        setPhase('typing');
      }
    }
  };

  useEffect(() => {
    alive.current = true;
    startListening();
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1.12, duration: 650, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 650, useNativeDriver: true }),
      ])
    );
    loop.start();
    const cycle = setInterval(() => setExample((i) => i + 1), 2600);
    return () => {
      alive.current = false;
      loop.stop();
      clearInterval(cycle);
      try {
        if (recorder.isRecording) recorder.stop();
      } catch {
        // Already stopped.
      }
      setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Long recordings stop on their own, and so does a pause of about two
  // seconds once something has been said.
  const heardAt = useRef(null);
  const finishing = useRef(false);
  useEffect(() => {
    if (phase !== 'listening' || !recState.isRecording || finishing.current) return;
    const now = recState.durationMillis ?? 0;
    if (typeof recState.metering === 'number' && recState.metering > SPEECH_DB) heardAt.current = now;
    const quiet = heardAt.current != null && now - heardAt.current >= SILENCE_MS;
    if (now >= MAX_MS || quiet) {
      finishing.current = true;
      finishListening();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recState.durationMillis]);

  const explain = (err) => {
    if (err.status === 404) return 'Tell Daizo is almost ready. It will work as soon as the server update is live.';
    if (err.code === 'NO_CREDITS' || err.code === 'NEED_CREDITS' || err.status === 402)
      return 'Not enough credits for this. Your free credits top up every month.';
    if (err.code === 'DRAFT_EXPIRED' || err.status === 410) return 'That one timed out. Tap the mic and say it again.';
    if (err.code === 'AUDIO_TOO_LONG' || err.status === 413) return 'That was too long. Try a shorter sentence (under 30 seconds).';
    if (err.code === 'ITINERARY_ADMIN_ONLY') return ITINERARY_ADMIN_ONLY;
    if (err.status === 403) return "You're not in this group any more, so Daizo can't add things here.";
    if (err.code === 'ASSISTANT_UNAVAILABLE' || err.status === 503)
      return 'Tell Daizo is being switched on. Please try again a little later.';
    return err.message || 'Something went wrong. Try again.';
  };

  const ask = async (send) => {
    setPlanning(false);
    setPhase('thinking');
    try {
      let result = await send();
      if (!alive.current) return;
      // A whole trip plan may come back as a job to wait for.
      if (result?.jobId && !result.drafts) {
        setPlanning(true);
        result = await waitForAssistantJob(result.jobId, { isAlive: () => alive.current });
        if (!alive.current || !result) return;
      }
      // Keep talking about the same plan: the next request refines this one.
      const plan = (result?.drafts ?? []).find((d) => d.kind === 'itinerary');
      followUpId.current = plan?.draftId ?? null;
      setAnswer(result);
      setPhase('result');
    } catch (err) {
      if (!alive.current) return;
      setError(explain(err));
      setPhase('error');
    }
  };

  const finishListening = async () => {
    let uri = null;
    const length = recState.durationMillis ?? 0;
    try {
      await recorder.stop();
      uri = recorder.uri;
    } catch {
      // Fall through: nothing recorded.
    }
    if (!uri || length < MIN_MS) {
      discard(uri);
      setError("Didn't catch that. Tap the mic and try again.");
      setPhase('error');
      return;
    }
    await ask(() =>
      askByVoice({ uri, name: `tell-daizo-${Date.now()}.m4a`, type: 'audio/m4a' }, groupId, 'phone', context()).finally(() =>
        discard(uri)
      )
    );
  };

  const sendText = () => {
    const value = text.trim();
    if (!value) return;
    setText('');
    ask(() => askByText(value, groupId, 'phone', context()));
  };

  // The itinerary changed: say so, and offer to put it back.
  const confirmItinerary = (draft) => {
    AppAlert.alert('Itinerary updated', 'Everyone in the group can see the new plan.', [
      {
        text: 'Undo',
        style: 'cancel',
        onPress: async () => {
          try {
            await undoItineraryChange(groupId, draft.draftId);
            onDone?.(null, draft);
          } catch (err) {
            AppAlert.alert('Could not undo', explain(err));
          }
        },
      },
      { text: 'OK' },
    ]);
  };

  const setIt = async (draft, edits = {}) => {
    setSaving(draft.draftId);
    try {
      const created = await commitDraft(draft.draftId, edits);
      if (draft.kind === 'itinerary') {
        followUpId.current = null;
        onDone?.(created, draft);
        onClose();
        // Wait for the sheet to finish sliding away: iOS cannot present the
        // alert while this Modal is still dismissing, and the half-presented
        // alert froze the whole screen.
        setTimeout(() => confirmItinerary(draft), 700);
        return;
      }
      if (created?.reminder) syncReminderAlarms();
      if (draft.kind === 'timer' && created?.task && draft.minutes) {
        await startTimer(created.task, draft.minutes, group).catch(() => {});
      }
      const rest = (answer?.drafts ?? []).filter((d) => d.draftId !== draft.draftId);
      onDone?.(created, draft);
      if (rest.length) setAnswer({ ...answer, drafts: rest });
      else onClose();
    } catch (err) {
      if (err.code === 'DRAFT_EXPIRED' || err.status === 410) {
        // Drafts last 10 minutes: start over rather than leave a dead card.
        setAnswer(null);
        setError(explain(err));
        setPhase('error');
        return;
      }
      if (draft.kind === 'itinerary' && (err.status === 403 || /admin/i.test(explain(err)))) {
        setAdminRefused(true);
        return;
      }
      AppAlert.alert('Could not save', explain(err));
    } finally {
      if (alive.current) setSaving(null);
    }
  };

  const drafts = (answer?.drafts ?? []).filter((d) => d.kind !== 'today' && d.kind !== 'unknown');

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Animated.View style={[styles.sheet, drag.sheetStyle]}>
            <View {...drag.handleProps}>
            <View style={styles.grabber} />
            <View style={styles.headerRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>Tell Daizo</Text>
                <Text style={styles.subtitle}>{group?.name ? `In ${group.name}` : 'Just me, or name a group'}</Text>
              </View>
              <TouchableOpacity style={styles.close} onPress={onClose} activeOpacity={0.7}>
                <Ionicons name="close" size={18} color={theme.text} />
              </TouchableOpacity>
            </View>
            </View>

            {phase === 'listening' && (
              <View style={styles.center}>
                <TouchableOpacity activeOpacity={0.85} onPress={finishListening} accessibilityLabel="Stop and send">
                  <Animated.View style={{ transform: [{ scale: pulse }] }}>
                    <LinearGradient colors={theme.gradient} style={styles.bigMic}>
                      <Ionicons name="mic" size={44} color="#04121C" />
                    </LinearGradient>
                  </Animated.View>
                </TouchableOpacity>
                <Text style={styles.listening}>
                  Listening{recState.durationMillis ? `  ${Math.floor(recState.durationMillis / 1000)}s` : ''}
                </Text>
                <Text style={styles.example}>{examples[example % examples.length]}</Text>
                <Text style={styles.hint}>Tap the mic when you're done. Hindi, English or Hinglish.</Text>
                <TouchableOpacity onPress={() => { try { recorder.stop(); } catch {} setPhase('typing'); }}>
                  <Text style={styles.link}>Type instead</Text>
                </TouchableOpacity>
              </View>
            )}

            {phase === 'thinking' && (
              <View style={styles.center}>
                <ActivityIndicator color={theme.accentGreen} size="large" />
                <Text style={styles.listening}>{planning ? 'Planning your trip…' : 'Understanding…'}</Text>
                {planning ? <Text style={styles.hint}>Daizo is checking the best places. This can take up to 30 seconds.</Text> : null}
              </View>
            )}

            {phase === 'typing' && (
              <View style={{ paddingVertical: spacing.md }}>
                <TextInput
                  style={styles.input}
                  value={text}
                  onChangeText={setText}
                  placeholder="Aman ko Sunday 10 baje rent yaad dilao"
                  placeholderTextColor={theme.textMuted}
                  autoFocus
                  multiline
                  returnKeyType="send"
                  blurOnSubmit
                  onSubmitEditing={sendText}
                />
                {error ? <Text style={styles.error}>{error}</Text> : null}
                <Row>
                  <SmallButton label="Speak" icon="mic-outline" onPress={startListening} styles={styles} theme={theme} />
                  <SmallButton label="Send" primary onPress={sendText} styles={styles} theme={theme} />
                </Row>
              </View>
            )}

            {phase === 'error' && (
              <View style={styles.center}>
                <Ionicons name="alert-circle-outline" size={38} color={theme.textMuted} />
                <Text style={styles.errorBig}>{error}</Text>
                <Row>
                  <SmallButton label="Try again" primary onPress={startListening} styles={styles} theme={theme} />
                  <SmallButton label="Type instead" onPress={() => setPhase('typing')} styles={styles} />
                </Row>
              </View>
            )}

            {phase === 'result' && (
              <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={{ paddingVertical: spacing.sm }} {...drag.pullProps}>
                {answer?.transcript ? <Text style={styles.transcript}>"{answer.transcript}"</Text> : null}
                {answer?.spoken && (!drafts.length || answer.question) && !drafts.some((d) => d.kind === 'itinerary') ? (
                  <Text style={styles.spoken}>{answer.question || answer.spoken}</Text>
                ) : null}
                {drafts.map((draft) =>
                  draft.kind === 'itinerary' && cannotEditItinerary ? (
                    <View key={draft.draftId} style={[styles.draft, styles.notAdmin]}>
                      <Ionicons name="lock-closed-outline" size={26} color={theme.textMuted} />
                      <Text style={styles.notAdminText}>
                        Sorry, you're not an admin of this group, so you can't change the itinerary. Ask an admin to make you an admin, then try again.
                      </Text>
                    </View>
                  ) : draft.kind === 'itinerary' ? (
                    <ItineraryDraftCard
                      key={draft.draftId}
                      draft={{ ...draft, reply: draft.reply ?? answer?.question ?? answer?.spoken }}
                      saving={saving === draft.draftId}
                      onApply={(edits) => setIt(draft, edits)}
                    />
                  ) : (
                  <View key={draft.draftId} style={styles.draft}>
                    <View style={styles.draftHead}>
                      <Ionicons name={KIND_ICON[draft.kind] ?? 'sparkles'} size={20} color={theme.accentGreen} />
                      <Text style={styles.draftTitle} numberOfLines={2}>
                        {draft.title || draft.description || draft.summary}
                      </Text>
                    </View>
                    {detailsOf(draft).map((line) => (
                      <Text key={line} style={styles.draftLine}>{line}</Text>
                    ))}
                    <Row>
                      <SmallButton
                        label={saving === draft.draftId ? 'Saving…' : 'Set it'}
                        icon={saving === draft.draftId ? null : 'checkmark'}
                        primary
                        onPress={() => setIt(draft)}
                        styles={styles}
                        theme={theme}
                      />
                    </Row>
                  </View>
                  )
                )}
                <Row>
                  <SmallButton label="Say it again" icon="mic-outline" onPress={startListening} styles={styles} theme={theme} />
                  <SmallButton label="Cancel" onPress={onClose} styles={styles} />
                </Row>
              </ScrollView>
            )}
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
      <AppAlertHost />
    </Modal>
  );
};

const Row = ({ children }) => <View style={{ flexDirection: 'row', gap: 10, marginTop: spacing.md }}>{children}</View>;

// Single-colour Ionicons beside the label, never emoji.
const SmallButton = ({ label, icon, onPress, primary, styles, theme }) =>
  primary ? (
    <TouchableOpacity style={{ flex: 1 }} onPress={onPress} activeOpacity={0.85}>
      <LinearGradient colors={theme.gradient} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={[styles.btn, styles.btnRow]}>
        {icon ? <Ionicons name={icon} size={18} color="#04121C" /> : null}
        <Text style={styles.btnTextPrimary}>{label}</Text>
      </LinearGradient>
    </TouchableOpacity>
  ) : (
    <TouchableOpacity style={[styles.btn, styles.btnRow, styles.btnPlain, { flex: 1 }]} onPress={onPress} activeOpacity={0.8}>
      {icon ? <Ionicons name={icon} size={18} color={theme?.text} /> : null}
      <Text style={styles.btnText}>{label}</Text>
    </TouchableOpacity>
  );

const makeStyles = (theme) =>
  StyleSheet.create({
    backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
    sheet: {
      backgroundColor: theme.sheet,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      paddingHorizontal: spacing.lg,
      paddingBottom: spacing.xl + 12,
      paddingTop: spacing.sm,
      borderTopWidth: 1,
      borderColor: theme.border,
    },
    grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: theme.border, marginBottom: spacing.md },
    headerRow: { flexDirection: 'row', alignItems: 'center' },
    title: { color: theme.text, fontSize: 22, fontWeight: '800' },
    subtitle: { color: theme.textMuted, fontSize: 13, marginTop: 2 },
    close: { width: 34, height: 34, borderRadius: 17, backgroundColor: theme.surface, alignItems: 'center', justifyContent: 'center' },
    center: { alignItems: 'center', paddingVertical: spacing.lg },
    bigMic: { width: 112, height: 112, borderRadius: 56, alignItems: 'center', justifyContent: 'center' },
    listening: { color: theme.text, fontSize: 17, fontWeight: '800', marginTop: spacing.lg },
    example: { color: theme.textSoft, fontSize: 15, marginTop: spacing.sm, textAlign: 'center' },
    hint: { color: theme.textMuted, fontSize: 12.5, marginTop: spacing.sm, textAlign: 'center' },
    link: { color: theme.accentGreen, fontSize: 14, fontWeight: '700', marginTop: spacing.md, padding: 6 },
    input: {
      minHeight: 76,
      borderRadius: radius.md,
      backgroundColor: theme.card2,
      color: theme.text,
      fontSize: 16,
      padding: 14,
      textAlignVertical: 'top',
    },
    error: { color: theme.textMuted, fontSize: 13, marginTop: spacing.sm },
    errorBig: { color: theme.text, fontSize: 15, marginTop: spacing.md, textAlign: 'center', lineHeight: 21 },
    transcript: { color: theme.textMuted, fontSize: 14, fontStyle: 'italic', marginBottom: spacing.sm },
    spoken: { color: theme.text, fontSize: 15, lineHeight: 21, marginBottom: spacing.sm },
    draft: { backgroundColor: theme.card2, borderRadius: 18, padding: 14, marginTop: spacing.sm },
    notAdmin: { alignItems: 'center', paddingVertical: 20 },
    notAdminText: { color: theme.text, fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: spacing.sm },
    draftHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 },
    draftTitle: { color: theme.text, fontSize: 16.5, fontWeight: '800', flex: 1 },
    draftLine: { color: theme.textSoft, fontSize: 13.5, marginTop: 3, marginLeft: 30 },
    btn: { height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
    btnRow: { flexDirection: 'row', gap: 6 },
    btnPlain: { backgroundColor: theme.surface },
    btnText: { color: theme.text, fontSize: 15, fontWeight: '700' },
    btnTextPrimary: { color: '#04121C', fontSize: 15, fontWeight: '800' },
  });

export default TellDaizoSheet;
