const { z } = require('zod');
const { STAGES } = require('../utils/taskRules');

/**
 * The Tasks module's fields, shared by "new task" (under a group) and "change
 * a task". All optional, so an app from before lists existed keeps working.
 */
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

// A list or section key: short, lower-case, no spaces. Free on purpose, so a
// new kind of list needs no server release.
const listKey = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z][a-z0-9_]{0,29}$/, 'A list key is lower-case letters, digits and _');

const timerMinutes = z.number().int().min(1).max(600);

// What "Make sure it gets done" was set to. A reminder is made after the
// task (POST /groups/:id/reminders with `task`), which fills this in itself.
const timerAlert = z.object({ kind: z.literal('timer'), minutes: timerMinutes });
const reminderAlert = z.object({ kind: z.literal('reminder'), reminderId: objectId });

const subtasks = z
  .array(
    z.object({
      // Sent back on an edit so a subtask keeps its id.
      _id: objectId.optional(),
      title: z.string().min(1).max(200),
      done: z.boolean().default(false),
    })
  )
  .max(20);

// Repeating tasks (spec 3.7): personal and group.
const repeatField = z.enum(['daily', 'weekly', 'monthly']).nullable();

const listFields = {
  list: listKey.optional(),
  quantity: z.string().trim().max(60).optional(),
  section: z.union([listKey, z.literal('')]).optional(),
  stage: z.enum(STAGES).nullable().optional(),
  amount: z.number().min(0).max(1e9).nullable().optional(),
};

module.exports = { objectId, listKey, timerMinutes, timerAlert, reminderAlert, subtasks, listFields, repeatField };
