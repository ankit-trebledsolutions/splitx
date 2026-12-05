const Task = require('../models/Task');
const Group = require('../models/Group');
const Message = require('../models/Message');
const Reminder = require('../models/Reminder');
const ApiError = require('../utils/ApiError');
const groupService = require('./group.service');
const messageService = require('./message.service');
const notificationService = require('./notification.service');
const reminderService = require('./reminder.service');
const realtime = require('../realtime/socket');
const {
  DEFAULT_LIST,
  isQuietList,
  wantedStatus,
  stageFor,
  firstStage,
  claimProblem,
  dayBounds,
} = require('../utils/taskRules');

const USER_FIELDS = 'name email';
const POPULATE = [
  { path: 'assignees', select: USER_FIELDS },
  { path: 'createdBy', select: USER_FIELDS },
  { path: 'completedBy', select: USER_FIELDS },
  { path: 'claimedBy', select: USER_FIELDS },
  { path: 'activeTimer.userId', select: USER_FIELDS },
  { path: 'source.user', select: USER_FIELDS },
];
// My Day never shows more than this, however many groups someone is in.
const MY_DAY_LIMIT = 300;

const idsOf = (users) => users.map((user) => user?._id ?? user);
const sameIds = (a, b) => {
  const left = idsOf(a).map(String).sort();
  const right = idsOf(b).map(String).sort();
  return left.length === right.length && left.every((id, i) => id === right[i]);
};

const CLAIM_ERRORS = {
  NOT_YOURS: [403, 'Only the person who claimed it can give it back'],
  NOT_SELF: [403, 'You can only claim an item for yourself'],
  TAKEN: [409, 'Someone else is already bringing this'],
};
const claimError = (code) => new ApiError(...CLAIM_ERRORS[code], { code: `CLAIM_${code}` });

/**
 * Tells every phone in the group that a task changed, so open lists update
 * without a pull: the tick on "Milk" shows on the other phone in a moment.
 * The task itself rides along, except when it is gone.
 */
const publish = (task, action) => {
  const groupId = String(task.group?._id ?? task.group);
  realtime.emitToGroup(groupId, 'task:changed', {
    groupId,
    taskId: String(task._id),
    action,
    ...(action === 'deleted' ? {} : { task: task.toJSON() }),
  });
};

// Assignees are shown to the whole group with their name and email, so each
// must already be in it: anyone else would be a stranger's details handed out.
const assertMembers = (group, userIds) => {
  const memberIds = new Set(group.members.map((m) => m._id.toString()));
  for (const id of userIds) {
    if (!memberIds.has(id.toString())) throw ApiError.badRequest('Assignees must be group members');
  }
};

/**
 * Where a task made from a chat message came from. The quoted person is
 * whoever sent that message in this group, read from the message itself
 * rather than taken from the request, so a request cannot put an outsider's
 * name and email on the card. Without a message, only a member may be named.
 */
const sourceFor = async (group, source) => {
  if (!source) return {};
  const { message: messageId, user, text, at } = source;
  if (messageId) {
    const message = await Message.findOne({ _id: messageId, group: group._id }).select('sender createdAt').lean();
    if (!message) throw ApiError.badRequest('The quoted message is not in this group');
    return { message: message._id, user: message.sender ?? undefined, text, at: at ?? message.createdAt };
  }
  if (user && !group.members.some((m) => m._id.equals(user))) {
    throw ApiError.badRequest('The quoted person must be a group member');
  }
  return { user, text, at };
};

// Tasks from before lists existed have no `list`: they are on the plain one.
const onList = (list) => (list === DEFAULT_LIST ? { $in: [DEFAULT_LIST, null] } : list);

const listTasks = async (groupId, userId, { list } = {}) => {
  await groupService.getGroupForMember(groupId, userId);
  return Task.find({ group: groupId, ...(list ? { list: onList(list) } : {}) })
    .populate(POPULATE)
    .sort({ status: 1, dueAt: 1, createdAt: -1 });
};

/**
 * My Day: across all of someone's groups, what is due today where they are,
 * plus what is overdue and still open. Only tasks that are theirs to do:
 * assigned to them, or assigned to nobody. Each carries its group's name and
 * type for the chip on the row.
 */
const myDay = async (userId, tz) => {
  const day = dayBounds(tz);
  const groups = await Group.find({ members: userId }).select('name groupType').lean();
  const byId = new Map(groups.map((group) => [String(group._id), group]));

  const tasks = await Task.find({
    group: { $in: groups.map((group) => group._id) },
    dueAt: { $ne: null, $lt: day.end },
    $and: [
      { $or: [{ dueAt: { $gte: day.start } }, { status: 'open' }] },
      { $or: [{ assignees: userId }, { assignees: { $size: 0 } }] },
    ],
  })
    .populate(POPULATE)
    .sort({ dueAt: 1, createdAt: 1 })
    .limit(MY_DAY_LIMIT);

  return {
    day,
    tasks: tasks.map((task) => {
      const group = byId.get(String(task.group));
      return { ...task.toJSON(), group: { _id: group._id, name: group.name, groupType: group.groupType ?? 'trip' } };
    }),
  };
};

const createTask = async (userId, groupId, payload) => {
  const group = await groupService.getGroupForMember(groupId, userId);

  const assignees = payload.assignees ?? [];
  assertMembers(group, assignees);
  const source = await sourceFor(group, payload.source);
  const list = payload.list ?? DEFAULT_LIST;
  const stage = firstStage({ list, stage: payload.stage });
  // A card dropped straight into the Done column is a finished task.
  const done = stage === 'done';

  const task = await Task.create({
    group: groupId,
    title: payload.title,
    notes: payload.notes,
    priority: payload.priority,
    assignees,
    dueAt: payload.dueAt ?? null,
    list,
    quantity: payload.quantity,
    section: payload.section,
    stage,
    amount: payload.amount ?? null,
    alert: payload.alert ?? null,
    ...(done ? { status: 'done', completedAt: new Date(), completedBy: userId } : {}),
    subtasks: payload.subtasks ?? [],
    links: payload.links ?? [],
    source,
    createdBy: userId,
  });

  await task.populate(POPULATE);
  publish(task, 'created');

  // Starter items (`quiet`) and the lists that fill up by the dozen stay out
  // of the chat and the notifications.
  if (payload.quiet || isQuietList(list)) return task;

  // The card names who the task is for ("Task added for Rajeev").
  await messageService.postActivity({
    groupId,
    senderId: userId,
    type: 'task',
    text: task.title,
    task: task._id,
    assignees: idsOf(task.assignees),
  });

  await notificationService.notifyGroup({
    groupId,
    actorId: userId,
    type: 'task',
    title: 'Task Added',
    body: `New task "${task.title}" was added to your shared list.`,
    entityId: task._id,
  });

  return task;
};

const getTaskForMember = async (taskId, userId) => {
  const task = await Task.findById(taskId).populate(POPULATE);
  if (!task) throw ApiError.notFound('Task not found');
  await groupService.getGroupForMember(task.group, userId);
  return task;
};

/**
 * "I'll bring it", or giving it back. Taking an item is done in one step in
 * the database, so two phones tapping at the same moment cannot both win.
 */
const setClaim = async (task, wanted, userId, group) => {
  const problem = claimProblem({ task, wanted, userId, adminId: group.adminId });
  if (problem) throw claimError(problem);
  if (wanted === null) {
    task.claimedBy = null;
    task.claimedAt = null;
    return;
  }
  const claimedAt = task.claimedAt ?? new Date();
  const won = await Task.findOneAndUpdate(
    { _id: task._id, claimedBy: { $in: [null, userId] } },
    { $set: { claimedBy: userId, claimedAt } },
    { timestamps: false }
  );
  if (!won) throw claimError('TAKEN');
  task.claimedBy = userId;
  task.claimedAt = claimedAt;
};

const updateTask = async (taskId, userId, payload) => {
  const task = await getTaskForMember(taskId, userId);
  const wasDone = task.status === 'done';
  const assigneesBefore = idsOf(task.assignees);
  const group =
    payload.assignees !== undefined || payload.claimedBy !== undefined
      ? await groupService.getGroupForMember(task.group, userId)
      : null;
  // The same rule as createTask: nobody outside the group can be assigned.
  if (payload.assignees !== undefined) assertMembers(group, payload.assignees);

  if (payload.alert?.kind === 'reminder') {
    const linked = await Reminder.exists({ _id: payload.alert.reminderId, task: task._id, earlyOf: null });
    if (!linked) throw ApiError.badRequest('That reminder is not set on this task');
  }
  if (payload.claimedBy !== undefined) await setClaim(task, payload.claimedBy, userId, group);

  const fields = [
    'title',
    'notes',
    'priority',
    'assignees',
    'dueAt',
    'subtasks',
    'links',
    'list',
    'quantity',
    'section',
    'amount',
    'alert',
  ];
  for (const field of fields) {
    if (payload[field] !== undefined) task[field] = payload[field];
  }

  // Whose timer and since when is the server's to say, not the request's.
  if (payload.activeTimer !== undefined) {
    task.activeTimer = payload.activeTimer
      ? { userId, startedAt: new Date(), minutes: payload.activeTimer.minutes }
      : null;
  }

  // Only a real change of status moves these: sending "done" again for a task
  // that is already done keeps who finished it and when. A board column
  // counts as a status: moving a card to Done finishes it.
  const wanted = wantedStatus(payload);
  if (wanted === 'done' && !wasDone) {
    task.status = 'done';
    task.completedAt = new Date();
    task.completedBy = userId;
  } else if (wanted === 'open') {
    task.status = 'open';
    task.completedAt = null;
    task.completedBy = null;
  }
  task.stage = stageFor({ stage: task.stage }, payload, task.status);
  // Nobody is still working on a finished task.
  if (task.status === 'done') task.activeTimer = null;

  await task.save();
  await task.populate(POPULATE);

  const finished = task.status === 'done' && !wasDone;
  // A finished task stops ringing. Reopening does not bring the reminder
  // back by itself: the app asks "Turn the reminder back on?".
  if (finished) await reminderService.disableForTask(task._id);
  // Nothing about it is left to act on: "Task Added", its reminders.
  if (finished) await notificationService.clearForTask(task._id);
  // "The assignees" hear a reminder, so it has to follow who they are.
  if (!sameIds(assigneesBefore, task.assignees)) await reminderService.syncForTask(task);

  publish(task, 'updated');

  // "Task completed" in the chat, naming who it was for and who did it (the
  // card's sender). Reopening takes the card back, so the chat never says a
  // task is done while it is open, and ticking it again posts a fresh one.
  if (finished && !isQuietList(task.list)) {
    await messageService.postActivity({
      groupId: task.group,
      senderId: userId,
      type: 'task_done',
      text: task.title,
      task: task._id,
      assignees: idsOf(task.assignees),
    });
  } else if (task.status === 'open' && wasDone) {
    await messageService.removeCards({ task: task._id, type: 'task_done' });
  }

  return task;
};

const deleteTask = async (taskId, userId) => {
  const task = await getTaskForMember(taskId, userId);
  if (!task.createdBy._id.equals(userId)) {
    throw ApiError.forbidden('Only the task creator can delete it');
  }
  await reminderService.removeForTask(task._id);
  await messageService.deleteForEntity('task', task._id);
  await notificationService.clearForTask(task._id);
  await task.deleteOne();
  publish(task, 'deleted');
};

module.exports = { listTasks, myDay, createTask, getTaskForMember, updateTask, deleteTask };
