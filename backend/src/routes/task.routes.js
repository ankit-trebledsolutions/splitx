const { Router } = require('express');
const { z } = require('zod');
const validate = require('../middleware/validate');
const { protect } = require('../middleware/auth');
const controller = require('../controllers/task.controller');
const { listFields, timerMinutes, timerAlert, reminderAlert, subtasks, repeatField } = require('./taskFields');

const router = Router();
router.use(protect);

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const webLink = z.string().max(500).regex(/^https?:\/\//i, 'Links must start with http:// or https://');
const taskParams = { params: z.object({ taskId: objectId }) };

const updateTaskSchema = {
  params: z.object({ taskId: objectId }),
  // Where the person is: a repeating task's next due date is counted there.
  query: z.object({ tz: z.string().max(64).optional() }),
  body: z.object({
    repeat: repeatField.optional(),
    title: z.string().min(1).max(200).optional(),
    notes: z.string().max(500).optional(),
    priority: z.enum(['high', 'med', 'low']).optional(),
    assignees: z.array(objectId).optional(),
    dueAt: z.coerce.date().nullish(),
    status: z.enum(['open', 'done']).optional(),
    subtasks: subtasks.optional(),
    ...listFields,
    // "I'll bring it": your own id to claim, null to give it back.
    claimedBy: objectId.nullable().optional(),
    alert: z.discriminatedUnion('kind', [timerAlert, reminderAlert]).nullable().optional(),
    // Starting a timer on the task ({ minutes }), or stopping it (null).
    activeTimer: z.object({ minutes: timerMinutes }).nullable().optional(),
    links: z
      // Web links only: every member's phone opens these with one tap.
      .array(z.object({ title: z.string().max(120).optional(), url: webLink }))
      .max(10)
      .optional(),
  }),
};

// A personal task (spec 3.7): the group task's fields minus the people.
const createPersonalSchema = {
  body: z.object({
    title: z.string().min(1, 'Task title is required').max(200),
    notes: z.string().max(500).optional(),
    priority: z.enum(['high', 'med', 'low']).default('med'),
    dueAt: z.coerce.date().nullish(),
    subtasks: subtasks.optional(),
    list: listFields.list,
    quantity: listFields.quantity,
    section: listFields.section,
    amount: listFields.amount,
    // A reminder is made after the task (POST /reminders with `task`).
    alert: timerAlert.nullable().optional(),
    repeat: repeatField.optional(),
    links: z
      .array(z.object({ title: z.string().max(120).optional(), url: webLink }))
      .max(10)
      .optional(),
  }),
};

const listMineSchema = {
  query: z.object({
    status: z.enum(['open', 'done']).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    undated: z
      .enum(['true', 'false', '1', '0'])
      .transform((v) => v === 'true' || v === '1')
      .optional(),
    offset: z.coerce.number().int().min(0).max(100000).default(0),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  }),
};

router.post('/', validate(createPersonalSchema), controller.createPersonalTask);

// Before /:taskId, or "my-day" and "mine" would be read as a task id.
const myDaySchema = { query: z.object({ tz: z.string().max(64).optional() }) };
router.get('/my-day', validate(myDaySchema), controller.myDay);
router.get('/mine', validate(listMineSchema), controller.listMine);

router.get('/:taskId', validate(taskParams), controller.getTask);
router.patch('/:taskId', validate(updateTaskSchema), controller.updateTask);
router.delete('/:taskId', validate(taskParams), controller.deleteTask);

module.exports = router;
