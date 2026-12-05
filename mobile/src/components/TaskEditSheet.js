import React, { useEffect, useState } from 'react';
import NewTaskSheet from './NewTaskSheet';
import AppAlert from './AppAlert';
import { fetchTask, deleteTask } from '../api/tasks.api';
import { fetchGroup } from '../api/groups.api';
import { fetchReminders, fetchMyReminders } from '../api/reminders.api';
import { afterTaskDeleted, reminderIdOf } from '../utils/taskEffects';
import { saveTaskEdit, startTaskTimer } from '../utils/taskEdit';

const idOf = (value) => {
  const id = value?._id ?? value;
  return id ? String(id) : null;
};

// A task as the lists hold it has everything the sheet shows. One from a
// summary (Home, a chat card) may not, and is read again first.
const isWhole = (task) => Boolean(task && task.createdBy !== undefined && task.status !== undefined);

/**
 * Tapping a task opens it here: the same sheet as "+ Task", filled in with
 * what the task has (its reminder and timer too), to change and save, delete,
 * or start its timer. Used by the group's Tasks tab, My Day, Home and the
 * task screen, so a task is changed the same way wherever it is tapped.
 *
 *   task        the task tapped, or null when the sheet is closed
 *   members     the group's members, when the screen already has them
 *   reminders   the group's reminders, when the screen already has them
 *   onSaved(task) / onDeleted(task)   to update the screen's own list
 *   navigation  to open the Timer screen
 */
const TaskEditSheet = ({ task, members: given, reminders: knownReminders, onClose, onSaved, onDeleted, navigation }) => {
  // Kept while the sheet slides away, so it does not turn into "New task".
  const [current, setCurrent] = useState(null);
  const [members, setMembers] = useState([]);
  const [reminder, setReminder] = useState(null);
  const open = Boolean(task) && Boolean(current) && idOf(current) === idOf(task);

  useEffect(() => {
    if (!task) return undefined;
    let active = true;
    setReminder(null);
    if (isWhole(task)) {
      setCurrent(task);
    } else {
      setCurrent(null);
      fetchTask(task._id)
        .then((whole) => active && setCurrent(whole))
        .catch((err) => {
          if (!active) return;
          AppAlert.alert('Could not open the task', err.message);
          onClose();
        });
    }
    return () => {
      active = false;
    };
    // Only a different task re-opens it; the same one updated keeps the draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idOf(task)]);

  // Who it can be given to, and its reminder as it is now.
  useEffect(() => {
    if (!current || !task) return undefined;
    let active = true;
    const groupId = idOf(current.group);
    if (given?.length) setMembers(given);
    else if (groupId) {
      fetchGroup(groupId)
        .then((group) => active && setMembers((group?.members ?? []).filter((m) => m?._id)))
        .catch(() => {});
    }
    const reminderId = reminderIdOf(current);
    if (reminderId) {
      const known = knownReminders?.find((r) => idOf(r) === String(reminderId));
      if (known) setReminder(known);
      else {
        // A personal task's reminder is in no group's list, only in mine.
        (groupId ? fetchReminders(groupId) : fetchMyReminders())
          .then((list) => active && setReminder(list.find((r) => idOf(r) === String(reminderId)) ?? null))
          .catch(() => {});
      }
    }
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?._id, Boolean(task)]);

  const save = async (changes, ensure) => {
    try {
      const updated = await saveTaskEdit(current, changes, ensure, reminder);
      onSaved?.(updated);
      onClose();
    } catch (err) {
      AppAlert.alert('Could not save the task', err.message);
    }
  };

  const confirmDelete = () => {
    AppAlert.alert('Delete task', `Delete "${current.title}"? This cannot be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteTask(current._id);
            afterTaskDeleted(current);
            onDeleted?.(current);
            onClose();
          } catch (err) {
            AppAlert.alert('Could not delete task', err.message);
          }
        },
      },
    ]);
  };

  const startNow = (minutes) => {
    onClose();
    startTaskTimer(current, minutes, navigation).catch((err) =>
      AppAlert.alert('Could not start the timer', err.message)
    );
  };

  return (
    <NewTaskSheet
      visible={open}
      task={current}
      reminder={reminder}
      members={members}
      personal={Boolean(current) && !idOf(current.group)}
      onClose={onClose}
      onSubmit={save}
      onDelete={confirmDelete}
      onStartTimer={navigation ? startNow : undefined}
    />
  );
};

export default TaskEditSheet;
