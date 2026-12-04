import { updateTask } from '../api/tasks.api';
import { updateReminder, deleteReminder } from '../api/reminders.api';
import { syncReminderAlarms } from './reminderAlarms';
import { readTimer, stopTimer } from './taskTimer';

/**
 * What else has to happen on this phone when a task is ticked, unticked or
 * deleted, wherever that happens (group list, My Day, task screen, timer).
 * The server is expected to do the same for its side; doing it here too means
 * the alarm stops on this phone straight away, even before a sync. Every step
 * is best effort: the task change itself has already been saved.
 */

/** The reminder id a task points at, or null. The server may send it populated. */
export const reminderIdOf = (task) => {
  const id = task?.alert?.kind === 'reminder' ? task.alert.reminderId : null;
  return id?._id ?? id ?? null;
};

/** Saves the task -> reminder link on the server, so it survives a refresh. */
export const linkReminder = (task, reminderId) =>
  updateTask(task._id, { alert: { kind: 'reminder', reminderId } }).catch(() => null);

const stopTimerOn = async (task, tell = true) => {
  const running = await readTimer();
  if (running?.taskId === String(task._id)) await stopTimer({ tell });
};

/** After a task's status changed. Done: its timer stops and its reminder goes quiet. */
export const afterTaskStatus = async (task, status) => {
  if (status !== 'done') return;
  await stopTimerOn(task).catch(() => {});
  const reminderId = reminderIdOf(task);
  if (reminderId) {
    await updateReminder(reminderId, { enabled: false }).catch(() => {});
    syncReminderAlarms();
  }
};

/** After a task was deleted: its timer stops and its reminder goes with it. */
export const afterTaskDeleted = async (task) => {
  await stopTimerOn(task).catch(() => {});
  const reminderId = reminderIdOf(task);
  if (reminderId) {
    await deleteReminder(reminderId).catch(() => {});
    syncReminderAlarms();
  }
};
