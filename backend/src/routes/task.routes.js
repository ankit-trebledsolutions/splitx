const { Router } = require('express');
const { z } = require('zod');
const validate = require('../middleware/validate');
const { protect } = require('../middleware/auth');
const controller = require('../controllers/task.controller');
const { listFields, timerMinutes, timerAlert, reminderAlert, subtasks } = require('./taskFields');

const router = Router();
router.use(protect);

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const webLink = z.string().max(500).regex(/^https?:\/\//i, 'Links must start with http:// or https://');
const taskParams = { params: z.object({ taskId: objectId }) };

const updateTaskSchema = {
  params: z.object({ taskId: objectId }),
  body: z.object({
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

// Before /:taskId, or "my-day" would be read as a task id.
const myDaySchema = { query: z.object({ tz: z.string().max(64).optional() }) };
router.get('/my-day', validate(myDaySchema), controller.myDay);

router.get('/:taskId', validate(taskParams), controller.getTask);
router.patch('/:taskId', validate(updateTaskSchema), controller.updateTask);
router.delete('/:taskId', validate(taskParams), controller.deleteTask);

module.exports = router;
