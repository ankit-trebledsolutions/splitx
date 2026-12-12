const Notification = require('../models/Notification');
const Group = require('../models/Group');
const Task = require('../models/Task');
const Expense = require('../models/Expense');
const ApiError = require('../utils/ApiError');
const pushService = require('./push.service');
const { userCurrency } = require('../utils/money');

/**
 * Text about money is written for each reader (12 Dec 2026): a body may be a
 * function of the reader's currency ("INR", "USD", ...) instead of a string.
 * Returns each person's currency, for the people asked about.
 */
const currenciesOf = async (userIds) => {
  const User = require('../models/User');
  const rows = await User.find({ _id: { $in: userIds } }).select('currency').lean();
  const byId = new Map(rows.map((row) => [String(row._id), userCurrency(row)]));
  return (id) => byId.get(String(id)) ?? userCurrency(null);
};

/**
 * Fan a notification out to every group member except the actor, in-app and as
 * a device push. Failures are swallowed: a notification hiccup must never fail
 * the action that caused it.
 *
 * entityId: the expense/task the notification is about, so tapping the push can
 * open it directly.
 */
const notifyGroup = async ({ groupId, actorId, type, title, body, amount = null, entityId = null, exceptIds = [] }) => {
  try {
    const group = await Group.findById(groupId).select('members mutedBy');
    if (!group) return;
    // exceptIds: members told some other way (someone just added hears it directly).
    const skip = new Set(exceptIds.map(String));
    const recipients = group.members.filter((m) => !m.equals(actorId) && !skip.has(String(m)));
    if (!recipients.length) return;
    // One body for all, or written in each reader's own currency.
    const currency = typeof body === 'function' ? await currenciesOf(recipients) : null;
    const bodyFor = (user) => (currency ? body(currency(user)) : body);
    await Notification.insertMany(
      recipients.map((user) => ({ user, group: groupId, type, title, body: bodyFor(user), amount, entityId }))
    );
    // Members who muted the group still get the in-app entry, just no device push.
    const unmuted = recipients.filter((m) => !group.mutedBy.some((muted) => muted.equals(m)));
    // One push per wording, so each person reads their own currency.
    const byBody = new Map();
    for (const user of unmuted) byBody.set(bodyFor(user), [...(byBody.get(bodyFor(user)) ?? []), user]);
    for (const [text, users] of byBody) {
      // Not awaited: the request should not wait on Expo's push service.
      pushService.sendToUsers(users, {
        title,
        body: text,
        data: {
          type,
          groupId: groupId.toString(),
          ...(entityId ? { entityId: entityId.toString() } : {}),
        },
      });
    }
  } catch (err) {
    console.error('notifyGroup failed:', err.message);
  }
};

/**
 * Notify one person directly, for things that are about them rather than the
 * whole group (being removed from it, their AI itinerary finishing).
 *
 * groupId: pass it only when the person can still open that group, so tapping
 * the push lands there. Left out (as for a removal), no group is attached and
 * the tap opens the notification list instead of a group they've lost.
 *
 * entityId: what the notification is about when it is not a group — the
 * support report an admin answered — so the tap can open that instead.
 */
const notifyUser = async ({ userId, type, title, body: wording, groupId = null, entityId = null, pushType = type }) => {
  try {
    // Text about money is written in their own currency.
    const body = typeof wording === 'function' ? wording((await currenciesOf([userId]))(userId)) : wording;
    await Notification.create({ user: userId, group: groupId, type, title, body, entityId });
    pushService.sendToUsers([userId], {
      title,
      body,
      data: {
        // pushType: what the push says it is when that differs from the list entry's type.
        type: pushType,
        ...(groupId ? { groupId: groupId.toString() } : {}),
        ...(entityId ? { entityId: entityId.toString() } : {}),
      },
    });
  } catch (err) {
    console.error('notifyUser failed:', err.message);
  }
};

// Notifications about a task (entityId is the task) and about an expense.
const TASK_TYPES = ['task', 'reminder'];
const EXPENSE_TYPES = ['expense'];

/**
 * Takes notifications away once what they ask for is done: a task's once it
 * is finished or deleted, an expense's once it is paid or deleted. `users`
 * limits it to those people (one person's share was paid); everyone's
 * otherwise. Never throws, like the rest of this file.
 */
const clearAbout = async (entityId, types, users = null) => {
  try {
    await Notification.deleteMany({
      entityId,
      type: { $in: types },
      ...(users ? { user: { $in: users } } : {}),
    });
  } catch (err) {
    console.error('clearing notifications failed:', err.message);
  }
};
const clearForTask = (taskId) => clearAbout(taskId, TASK_TYPES);
const clearForExpense = (expenseId, users = null) => clearAbout(expenseId, EXPENSE_TYPES, users);

// An expense needs nothing more from this person once it is gone, paid in
// full (every share but the payer's own settled), or their own share is paid.
const expenseDoneFor = (expense, userId) => {
  if (!expense) return true;
  const owed = expense.splits.filter((s) => !s.user.equals(expense.paidBy));
  if (owed.every((s) => s.settled)) return true;
  return owed.some((s) => s.user.equals(userId) && s.settled);
};

const idsOf = (list) => [...new Set(list.filter((n) => n.entityId).map((n) => String(n.entityId)))];

/**
 * The person's notifications, newest first, without those about a task that
 * is done or gone or an expense they no longer owe anything on. Those are
 * deleted as they are found: it catches what was settled some other way (a
 * payment squaring the whole group) and what is older than clearing them as
 * it happens.
 */
const listForUser = async (userId) => {
  const list = await Notification.find({ user: userId }).sort({ createdAt: -1 }).limit(100);
  const taskIds = idsOf(list.filter((n) => TASK_TYPES.includes(n.type)));
  const expenseIds = idsOf(list.filter((n) => EXPENSE_TYPES.includes(n.type)));
  if (!taskIds.length && !expenseIds.length) return list;

  const [tasks, expenses] = await Promise.all([
    taskIds.length ? Task.find({ _id: { $in: taskIds } }).select('status').lean() : [],
    expenseIds.length
      ? Expense.find({ _id: { $in: expenseIds } }).select('paidBy splits.user splits.settled').lean()
      : [],
  ]);
  const openTasks = new Set(tasks.filter((t) => t.status !== 'done').map((t) => String(t._id)));
  const expenseById = new Map(expenses.map((e) => [String(e._id), e]));

  const stale = list.filter((n) => {
    if (!n.entityId) return false;
    const id = String(n.entityId);
    if (TASK_TYPES.includes(n.type)) return !openTasks.has(id);
    if (EXPENSE_TYPES.includes(n.type)) return expenseDoneFor(expenseById.get(id), userId);
    return false;
  });
  if (!stale.length) return list;

  await Notification.deleteMany({ _id: { $in: stale.map((n) => n._id) } }).catch((err) =>
    console.error('clearing notifications failed:', err.message)
  );
  const gone = new Set(stale.map((n) => String(n._id)));
  return list.filter((n) => !gone.has(String(n._id)));
};

const getOwn = async (notificationId, userId) => {
  const notification = await Notification.findById(notificationId);
  if (!notification) throw ApiError.notFound('Notification not found');
  if (!notification.user.equals(userId)) {
    throw ApiError.forbidden('Not your notification');
  }
  return notification;
};

const markRead = async (notificationId, userId) => {
  const notification = await getOwn(notificationId, userId);
  notification.read = true;
  await notification.save();
  return notification;
};

const markAllRead = (userId) =>
  Notification.updateMany({ user: userId, read: false }, { $set: { read: true } });

const remove = async (notificationId, userId) => {
  const notification = await getOwn(notificationId, userId);
  await notification.deleteOne();
};

const clearAll = (userId) => Notification.deleteMany({ user: userId });

module.exports = {
  notifyGroup,
  notifyUser,
  listForUser,
  markRead,
  markAllRead,
  remove,
  clearAll,
  clearForTask,
  clearForExpense,
};
