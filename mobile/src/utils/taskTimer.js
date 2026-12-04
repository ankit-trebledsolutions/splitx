import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import SplixAlarm from '../../modules/splix-alarm';
import { updateTask } from '../api/tasks.api';
import { isServerId } from './serverId';
import { alarmChannel } from './alarmChannel';

/**
 * The focus timer on a task ("Start 25 min").
 *
 * One timer runs at a time on a phone. It is kept in storage, not in memory,
 * so it survives the app being closed; when it ends the phone rings like a
 * reminder (the same alarm module), or shows a notification where alarms are
 * not available. The server is told when it starts and stops, so the rest of
 * the group sees "X is working on this".
 *
 * A timer is { taskId, title, groupId, groupName, minutes, endsAt, remainingMs }:
 * `endsAt` (epoch ms) while it runs, `remainingMs` while it is paused.
 */
const KEY = 'daizo.taskTimer';
const NOTIFICATION_ID = 'daizo-task-timer';
const SOUND = 'splix_alarm';

const listeners = new Set();
const announce = (timer) => listeners.forEach((listener) => listener(timer));

/** Calls `listener(timer | null)` whenever the timer starts, pauses or ends. */
export const onTimerChange = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const alarmsUsable = () =>
  Boolean(SplixAlarm) && (Platform.OS !== 'ios' || SplixAlarm.getPermissions().alarmKit);

/** The timer on this phone, running or paused, or null. One that has run out is forgotten. */
export const readTimer = async () => {
  try {
    const timer = JSON.parse((await AsyncStorage.getItem(KEY)) ?? 'null');
    if (!timer || !isServerId(timer.taskId)) return null;
    if (timer.endsAt && timer.endsAt <= Date.now()) {
      await AsyncStorage.removeItem(KEY);
      return null;
    }
    return timer;
  } catch {
    return null;
  }
};

/** How long is left, in ms. */
export const timeLeft = (timer, now = Date.now()) =>
  !timer ? 0 : timer.endsAt ? Math.max(0, timer.endsAt - now) : timer.remainingMs ?? 0;

/**
 * The running timer as an alarm for the alarm module, or null. The alarm's id
 * is the task's id: the phone only takes server ids, and a task has one timer.
 * reminderAlarms.js adds this to every sync, which would otherwise drop it.
 */
export const timerAlarm = (timer) =>
  timer?.endsAt && timer.endsAt > Date.now()
    ? {
        id: timer.taskId,
        fireAt: timer.endsAt,
        title: `Time's up: ${timer.title}`,
        body: timer.groupName ? `${timer.minutes} min timer in ${timer.groupName}` : `${timer.minutes} min timer`,
        groupId: isServerId(timer.groupId) ? timer.groupId : null,
        groupName: timer.groupName ?? null,
        taskId: timer.taskId,
        sound: SOUND,
        repeatMs: 0,
        repeatUntil: 0,
      }
    : null;

const disarm = async (taskId) => {
  try {
    if (SplixAlarm && taskId) await SplixAlarm.remove(taskId);
  } catch {
    // Nothing was set.
  }
  await Notifications.cancelScheduledNotificationAsync(NOTIFICATION_ID).catch(() => {});
};

const arm = async (timer) => {
  await disarm(timer.taskId);
  const alarm = timerAlarm(timer);
  if (!alarm) return;
  if (alarmsUsable()) {
    try {
      if (await SplixAlarm.upsert(alarm)) return;
    } catch {
      // Falls through to a notification.
    }
  }
  await Notifications.scheduleNotificationAsync({
    identifier: NOTIFICATION_ID,
    content: {
      title: alarm.title,
      body: alarm.body,
      sound: Platform.OS === 'ios' ? 'daizo_alarm_v2.caf' : 'splix_alarm.ogg',
      // The shape a task push carries, so a tap opens the task.
      data: { type: 'task', entityId: timer.taskId, ...(alarm.groupId ? { groupId: alarm.groupId } : {}) },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: new Date(timer.endsAt),
      channelId: await alarmChannel(),
    },
  }).catch(() => {});
};

const save = async (timer) => {
  if (timer) await AsyncStorage.setItem(KEY, JSON.stringify(timer));
  else await AsyncStorage.removeItem(KEY);
  announce(timer);
  return timer;
};

// Best effort: the timer on the phone works without the server knowing.
const tellServer = (taskId, activeTimer) => updateTask(taskId, { activeTimer }).catch(() => null);

/**
 * Starts a timer on a task, replacing any other that is running. Resolves to
 * the timer. `group` is { _id, name }, for the alarm's wording.
 */
export const startTimer = async (task, minutes, group) => {
  const previous = await readTimer();
  if (previous && previous.taskId !== String(task._id)) {
    await disarm(previous.taskId);
    tellServer(previous.taskId, null);
  }
  const timer = {
    taskId: String(task._id),
    title: task.title,
    groupId: group?._id ? String(group._id) : null,
    groupName: group?.name ?? null,
    minutes,
    endsAt: Date.now() + minutes * 60 * 1000,
    remainingMs: null,
  };
  await save(timer);
  await arm(timer);
  tellServer(timer.taskId, { minutes });
  return timer;
};

/** Pauses the running timer: nothing rings, and the group stops seeing it as being worked on. */
export const pauseTimer = async () => {
  const timer = await readTimer();
  if (!timer?.endsAt) return timer;
  await disarm(timer.taskId);
  tellServer(timer.taskId, null);
  return save({ ...timer, remainingMs: timeLeft(timer), endsAt: null });
};

/** Carries on a paused timer from where it stopped. */
export const resumeTimer = async () => {
  const timer = await readTimer();
  if (!timer || timer.endsAt) return timer;
  const left = Math.max(1000, timer.remainingMs ?? 0);
  const next = { ...timer, endsAt: Date.now() + left, remainingMs: null };
  await save(next);
  await arm(next);
  tellServer(next.taskId, { minutes: Math.max(1, Math.ceil(left / 60000)) });
  return next;
};

/**
 * Ends the timer, whether it ran out, was stopped, or its task was ticked.
 * `ringing`: it just ran out, so its alarm is ringing now and must be left alone.
 */
export const stopTimer = async ({ tell = true, ringing = false } = {}) => {
  let taskId = null;
  try {
    taskId = JSON.parse((await AsyncStorage.getItem(KEY)) ?? 'null')?.taskId ?? null;
  } catch {
    // Nothing stored.
  }
  if (!ringing) await disarm(isServerId(taskId) ? taskId : null);
  if (tell && isServerId(taskId)) tellServer(taskId, null);
  await save(null);
};

/** "24:59", or "1:05:00" past an hour. */
export const clock = (ms) => {
  const total = Math.ceil(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
};
