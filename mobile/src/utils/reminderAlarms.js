import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import SplixAlarm from '../../modules/splix-alarm';
import { hasToken } from '../api/sessionToken';
import { fetchMyReminders, markRemindersArmed } from '../api/reminders.api';
import { isServerId, serverIdOrNull } from './serverId';
import { readTimer, stopTimer, timerAlarm } from './taskTimer';
import { forbidIncomingCalls } from './incomingCalls';

/**
 * Reminders that ring like an alarm.
 *
 * The alarm is set on the phone itself (modules/splix-alarm), so it rings at
 * the exact minute with the app closed, the phone locked, or no signal. This
 * file keeps the phone's alarms in step with the reminders on the server:
 *
 *  - the whole list is re-read whenever the app opens or something changes;
 *  - a silent push from the server sets, moves or drops one alarm while the
 *    app is closed (see reminderPushTask.js).
 *
 * iPhones below iOS 26 (no AlarmKit), and an Android build from before the
 * alarm module existed, have no alarm clock to hand reminders to. There they are scheduled as ordinary
 * notifications instead: no ringing screen, but they still arrive on time.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
// A file in modules/splix-alarm/android/src/main/res/raw. When groups can pick
// their own sound, this is where the group's choice goes.
const DEFAULT_SOUND = 'splix_alarm';
const FALLBACK_PREFIX = 'splix-reminder-';
// iOS keeps at most 64 pending notifications per app; leave room for others.
const FALLBACK_LIMIT = 40;

// True when this build can ring a reminder as a real alarm.
export const alarmsSupported = Boolean(SplixAlarm);

// True when reminders can be handed to the alarm clock right now. On iOS the
// person can refuse alarms; their reminders then still arrive as notifications.
const alarmsUsable = () =>
  Boolean(SplixAlarm) && (Platform.OS !== 'ios' || SplixAlarm.getPermissions().alarmKit);

/** How a reminder repeats: 'daily' | 'weekly' | 'monthly' | null. Older ones only have repeatWeekly. */
export const repeatOf = (reminder) => reminder?.repeat ?? (reminder?.repeatWeekly ? 'weekly' : null);

// The same day of the month `months` later, at the same time; the 31st rings
// on the last day of a shorter month.
const addMonths = (at, months) => {
  const start = new Date(at);
  const day = start.getDate();
  const next = new Date(start);
  next.setDate(1);
  next.setMonth(next.getMonth() + months);
  const last = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
  next.setDate(Math.min(day, last));
  return next.getTime();
};

/**
 * When a reminder next rings, in epoch ms: its own time while that is ahead,
 * else its next daily, weekly or monthly turn. Null once there is nothing
 * left to ring.
 */
export const nextRingAt = (reminder, now = Date.now()) => {
  const at = new Date(reminder.remindAt).getTime();
  if (at > now) return at;
  const repeat = repeatOf(reminder);
  if (!repeat) return null;
  let next;
  if (repeat === 'monthly') {
    const from = new Date(at);
    const to = new Date(now);
    let months = (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth());
    next = addMonths(at, months);
    while (next <= now) {
      months += 1;
      next = addMonths(at, months);
    }
  } else {
    const step = repeat === 'daily' ? DAY_MS : WEEK_MS;
    next = at + (Math.floor((now - at) / step) + 1) * step;
  }
  const until = reminder.repeatUntil ? new Date(reminder.repeatUntil).getTime() : 0;
  return until && next > until ? null : next;
};

// A reminder (from the API or from a sync push) as the alarm the phone holds.
// A daily or weekly one is handed over as an interval the alarm clock repeats
// by itself. Months are not all the same length, so a monthly one is handed
// over as its next turn alone, and each sync (app open, reminder push) sets
// the turn after.
const toAlarm = (reminder) => ({
  id: String(reminder._id),
  fireAt:
    repeatOf(reminder) === 'monthly'
      ? (nextRingAt(reminder) ?? new Date(reminder.remindAt).getTime())
      : new Date(reminder.remindAt).getTime(),
  title: reminder.title,
  body: reminder.subtitle || '',
  groupId: reminder.group ? String(reminder.group) : null,
  groupName: reminder.groupName ?? null,
  taskId: reminder.task ? String(reminder.task) : null,
  sound: DEFAULT_SOUND,
  repeatMs: { daily: DAY_MS, weekly: WEEK_MS }[repeatOf(reminder)] ?? 0,
  repeatUntil: reminder.repeatUntil ? new Date(reminder.repeatUntil).getTime() : 0,
});

const signedIn = hasToken;

// ---- Without the alarm module: plain scheduled notifications ---------------

const cancelFallbackNotifications = async () => {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((request) => request.identifier.startsWith(FALLBACK_PREFIX))
      .map((request) => Notifications.cancelScheduledNotificationAsync(request.identifier))
  );
};

// Resolves to the ids of the reminders that now have a notification waiting.
const scheduleFallbackNotifications = async (reminders) => {
  await cancelFallbackNotifications();
  const upcoming = reminders
    .map((reminder) => ({ reminder, at: nextRingAt(reminder) }))
    .filter((entry) => entry.at)
    .sort((a, b) => a.at - b.at)
    .slice(0, FALLBACK_LIMIT);

  for (const { reminder, at } of upcoming) {
    await Notifications.scheduleNotificationAsync({
      identifier: `${FALLBACK_PREFIX}${reminder._id}`,
      content: {
        title: reminder.groupName ? `Reminder from ${reminder.groupName}: ${reminder.title}` : reminder.title,
        body: reminder.subtitle || reminder.groupName || 'Reminder',
        // The Daizo tone, bundled by the alarm module's podspec (iOS).
        sound: Platform.OS === 'ios' ? 'daizo_alarm_v2.caf' : 'default',
        // iPhones without AlarmKit (below iOS 26): break through Focus and
        // stay on the lock screen, the closest a notification gets to an alarm.
        ...(Platform.OS === 'ios' ? { interruptionLevel: 'timeSensitive' } : {}),
        priority: 'max',
        // The same shape a push carries, so a tap is routed the same way.
        data: {
          type: 'reminder',
          ...(reminder.group ? { groupId: String(reminder.group) } : {}),
          ...(reminder.task ? { entityId: String(reminder.task) } : {}),
        },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: new Date(at),
        channelId: 'default',
      },
    });
  }
  return upcoming.map(({ reminder }) => String(reminder._id));
};

// ---- Keeping the phone in step with the server -----------------------------

// Bumped on sign-out. A sync that was already under way when the person signed
// out must not put their alarms back afterwards.
let epoch = 0;

const syncOnce = async () => {
  const startedIn = epoch;
  if (!(await signedIn())) return;

  let reminders;
  try {
    reminders = await fetchMyReminders();
  } catch {
    // Offline, or a server from before this existed: what is already set stays set.
    return;
  }
  if (startedIn !== epoch || !(await signedIn())) return;

  // The server says which ones ring on this person's phone: not the ones they
  // switched off, nor other people's in a group they muted.
  const ringing = reminders.filter((reminder) => reminder.rings);

  const usable = alarmsUsable();
  let armed;
  if (!usable) {
    armed = await scheduleFallbackNotifications(ringing);
  } else {
    // "Hold exactly these" would drop a running task timer, which is an
    // alarm too (see taskTimer.js), so it goes in with the reminders. It is
    // not a reminder: the server is not told it is armed.
    const timer = timerAlarm(await readTimer());
    armed = await SplixAlarm.sync(timer ? [...ringing.map(toAlarm), timer] : ringing.map(toAlarm));
    if (timer) armed = armed.filter((id) => String(id) !== timer.id);
    if (Platform.OS === 'ios') {
      // Backup: any reminder iOS would not take as an alarm still gets a
      // plain notification, so it is never silently lost. With every one
      // armed, the notifications they replace go.
      const armedIds = new Set(armed.map(String));
      const missed = ringing.filter((reminder) => !armedIds.has(String(reminder._id)));
      if (missed.length) armed = armed.concat(await scheduleFallbackNotifications(missed));
      else await cancelFallbackNotifications();
    }
  }
  // Tells the server this phone has them, so its backup push at reminder time
  // goes only to people whose phone does not. Best-effort.
  if (armed.length) markRemindersArmed(armed).catch(() => {});
};

let running = null;
let again = false;

/**
 * Re-reads my reminders and makes the phone's alarms match. Safe to call as
 * often as anything changes: calls that arrive while one is in flight are
 * folded into a single follow-up run.
 */
export const syncReminderAlarms = () => {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await syncOnce();
      } while (again);
    } catch (err) {
      console.warn('Reminder alarms not synced:', err.message);
    } finally {
      running = null;
    }
  })();
  return running;
};

// Signing out: nothing may ring for whoever uses this phone next.
export const clearReminderAlarms = async () => {
  epoch += 1;
  // Group calls too: on an iPhone below iOS 26 SplixAlarm is null, so its clear() is not reached.
  forbidIncomingCalls();
  try {
    await stopTimer({ tell: false });
    if (SplixAlarm) await SplixAlarm.clear();
    if (!SplixAlarm || Platform.OS === 'ios') await cancelFallbackNotifications();
  } catch (err) {
    console.warn('Reminder alarms not cleared:', err.message);
  }
};

/**
 * A silent push from the server (backend reminderSync.service): set or move
 * one alarm, drop one, or read the whole list again. Runs with the app closed.
 */
export const applyReminderPush = async (data) => {
  if (data?.type !== 'reminder-sync') return;
  // A push that was already on its way when the person signed out.
  if (!(await signedIn())) return;

  if (!alarmsUsable() || data.action === 'refresh') {
    await syncReminderAlarms();
  } else if (data.action === 'upsert' && isServerId(data.reminder?._id)) {
    // The phone refuses an alarm whose group or task is not a server id too.
    const waiting = await SplixAlarm.upsert(toAlarm(data.reminder));
    if (waiting) markRemindersArmed([data.reminder._id]).catch(() => {});
  } else if (data.action === 'remove' && isServerId(data.reminderId)) {
    await SplixAlarm.remove(data.reminderId);
  }
};

// ---- Permissions -----------------------------------------------------------

/**
 * What the phone allows right now.
 *
 *  notifications  the alarm can be shown at all
 *  exactAlarm     it rings on the minute ("Alarms & reminders" in Android settings)
 *  fullScreen     the alarm screen can appear over the lock screen
 *  complete       nothing is missing
 *
 * The "...IsSetting" flags say whether that permission is a switch the person
 * can change on this Android version; where it is not, it is always granted.
 */
export const getAlarmPermissions = async () => {
  const notifications = await Notifications.getPermissionsAsync();
  if (!SplixAlarm) {
    return {
      alarms: false,
      notifications: notifications.granted,
      canAskNotifications: notifications.canAskAgain,
      exactAlarm: true,
      exactAlarmIsSetting: false,
      fullScreen: true,
      fullScreenIsSetting: false,
      complete: notifications.granted,
    };
  }
  if (Platform.OS === 'ios') {
    // iOS has no exact-alarm or full-screen switches: AlarmKit's own "Allow
    // alarms" covers both. Notifications are still asked for, for pushes.
    const { alarmKit, alarmKitCanAsk } = SplixAlarm.getPermissions();
    return {
      alarms: true,
      notifications: notifications.granted,
      canAskNotifications: notifications.canAskAgain,
      exactAlarm: true,
      exactAlarmIsSetting: false,
      fullScreen: true,
      fullScreenIsSetting: false,
      alarmKit,
      alarmKitCanAsk,
      complete: notifications.granted && alarmKit,
    };
  }
  const native = SplixAlarm.getPermissions();
  return {
    alarms: true,
    ...native,
    canAskNotifications: notifications.canAskAgain,
    complete: native.notifications && native.exactAlarm && native.fullScreen,
  };
};

// iOS: shows "Allow alarms?" (once). Resolves to whether reminders may ring as alarms.
export const requestAlarmAuthorization = async () => {
  if (Platform.OS !== 'ios' || !SplixAlarm) return false;
  const allowed = await SplixAlarm.requestAuthorization();
  if (allowed) syncReminderAlarms();
  return allowed;
};

// kind: 'exactAlarm' | 'fullScreen' | 'notifications' | 'app'
export const openAlarmSettings = (kind) => SplixAlarm?.openSettings(kind);

// ---- Opening the app from an alarm -----------------------------------------

/**
 * Where an alarm asked the app to go ("Open in Splix" on the alarm screen, or
 * a tap on a missed reminder), as [screen, params]. Handed over once. Another
 * app can hand the launch screen an "alarm" too, so an id that is not a
 * server id leads nowhere (the phone already refuses those; this is the
 * second check).
 */
export const takeAlarmRoute = () => {
  const alarm = SplixAlarm?.takeOpen();
  if (!alarm) return null;
  const taskId = serverIdOrNull(alarm.taskId);
  const groupId = serverIdOrNull(alarm.groupId);
  const id = serverIdOrNull(alarm.id);
  // A task timer that ran out: its alarm carries the task's own id.
  if (id && id === taskId) return ['TaskDetail', { taskId }];
  // The branded reminder screen, which links on to the task or group.
  if (id) return ['ReminderAlert', { alarm: { ...alarm, id, taskId, groupId } }];
  if (taskId) return ['TaskDetail', { taskId }];
  if (groupId) return ['GroupChat', { groupId, initialTab: 'reminders' }];
  return ['Reminders'];
};

/**
 * The app was opened while an alarm is ringing: put the alarm screen in front,
 * so there is always somewhere to answer it from.
 */
export const showRingingAlarm = () => {
  if (SplixAlarm?.getRinging()) SplixAlarm.showRinging().catch(() => {});
};

// type: 'fired' | 'stopped' | 'open'. Returns the subscription (or a no-op one).
export const addAlarmListener = (listener) =>
  SplixAlarm ? SplixAlarm.addListener('onAlarmEvent', listener) : { remove: () => {} };
