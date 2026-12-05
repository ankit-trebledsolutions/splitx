import { updateTask } from '../api/tasks.api';
import { createReminder, updateReminder, deleteReminder } from '../api/reminders.api';
import { fetchGroup } from '../api/groups.api';
import { reminderIdOf } from './taskEffects';
import { syncReminderAlarms } from './reminderAlarms';
import { readTimer, startTimer } from './taskTimer';
import AppAlert from '../components/AppAlert';

const idOf = (value) => {
  const id = value?._id ?? value;
  return id ? String(id) : null;
};

/**
 * Saves what the task sheet changed on a task that already exists, and what
 * it says under "Make sure it gets done":
 *   none      the reminder on it, if any, is deleted; a timer length is dropped
 *   timer     the timer length is stored (it is started from the task)
 *   reminder  the reminder on it is changed to match, or one is made
 *
 * `reminder` is the task's reminder as the app last saw it (or null), so only
 * what was actually changed is sent. The task is saved first; if the reminder
 * part then fails the task stays saved and that is said. Returns the task.
 */
export const saveTaskEdit = async (task, changes, ensure = { kind: 'none' }, reminder = null) => {
  const oldReminderId = reminderIdOf(task);
  const kindBefore = task.alert?.kind ?? 'none';

  let alert;
  if (ensure.kind === 'timer') {
    if (kindBefore !== 'timer' || task.alert?.minutes !== ensure.minutes) {
      alert = { kind: 'timer', minutes: ensure.minutes };
    }
  } else if (ensure.kind === 'none' && kindBefore !== 'none') {
    alert = null;
  }

  let updated = await updateTask(task._id, { ...changes, ...(alert !== undefined ? { alert } : {}) });
  // The server sends the link back as it has it; keep the one the app knows.
  if (!updated.alert && task.alert && alert === undefined) updated = { ...updated, alert: task.alert };

  try {
    if (ensure.kind === 'reminder' && updated.dueAt) {
      const wanted = {
        audience: ensure.audience,
        earlyMinutes: ensure.earlyMinutes ?? null,
        repeatWeekly: Boolean(ensure.repeatWeekly),
      };
      if (oldReminderId) {
        const patch = {};
        const dueBefore = task.dueAt ? new Date(task.dueAt).getTime() : null;
        const dueNow = new Date(updated.dueAt).getTime();
        if (dueBefore !== dueNow) patch.remindAt = updated.dueAt;
        if (updated.title !== task.title) patch.title = updated.title;
        if (!reminder || reminder.audience !== wanted.audience) patch.audience = wanted.audience;
        if (!reminder || (reminder.earlyMinutes ?? null) !== wanted.earlyMinutes) patch.earlyMinutes = wanted.earlyMinutes;
        if (!reminder || Boolean(reminder.repeatWeekly) !== wanted.repeatWeekly) patch.repeatWeekly = wanted.repeatWeekly;
        // A reminder ticked off with its task rings again once it is set anew.
        if (reminder && reminder.enabled === false && updated.status !== 'done') patch.enabled = true;
        if (Object.keys(patch).length) {
          await updateReminder(oldReminderId, patch);
          syncReminderAlarms();
        }
      } else {
        const made = await createReminder(idOf(updated.group), {
          task: updated._id,
          title: updated.title,
          remindAt: updated.dueAt,
          audience: wanted.audience,
          icon: 'alarm-outline',
          ...(wanted.earlyMinutes ? { earlyMinutes: wanted.earlyMinutes } : {}),
          ...(wanted.repeatWeekly ? { repeatWeekly: true } : {}),
        });
        const link = { kind: 'reminder', reminderId: made._id };
        updated = (await updateTask(updated._id, { alert: link }).catch(() => null)) ?? { ...updated, alert: link };
        syncReminderAlarms();
      }
    } else if (oldReminderId && ensure.kind !== 'reminder') {
      // "Nothing" or "Timer" now: the reminder goes.
      await deleteReminder(oldReminderId);
      syncReminderAlarms();
    }
  } catch (err) {
    AppAlert.alert('Task saved, but the reminder was not changed', err.message);
  }

  return updated;
};

/**
 * Starts the focus timer on a task and opens its screen. One timer runs at a
 * time on a phone: starting this one ends another, after asking.
 */
export const startTaskTimer = async (task, minutes, navigation) => {
  const running = await readTimer();
  const start = async () => {
    const groupId = idOf(task.group);
    // The group's name is for the alarm's wording; the timer starts without
    // it, and a personal task (Just me) has none.
    const name =
      task.group?.name ?? (groupId ? await fetchGroup(groupId).then((g) => g?.name).catch(() => null) : null);
    await startTimer(task, minutes, groupId ? { _id: groupId, name } : null);
    navigation.navigate('Timer', { taskId: task._id });
  };
  if (running && running.taskId !== String(task._id)) {
    AppAlert.alert('Another timer is running', `Stop the timer on "${running.title}" and start this one?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Start this one', onPress: start },
    ]);
  } else if (running) {
    navigation.navigate('Timer', { taskId: task._id });
  } else {
    await start();
  }
};
