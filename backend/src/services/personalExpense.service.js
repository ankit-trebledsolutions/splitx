const PersonalExpense = require('../models/PersonalExpense');
const ApiError = require('../utils/ApiError');
const budgetService = require('./budget.service');
const spendingService = require('./spending.service');
const { monthBounds, monthOf, nextMonthlyRun, wallClock, zoneOf, round2 } = require('../utils/spendingRules');

/**
 * "Just me" expenses (spec 3.1). Private: every call takes the asker's id and
 * only ever finds their own. Someone else's id is answered "not found", never
 * "forbidden", so nobody can even learn that it exists.
 */

const findOwn = async (expenseId, userId) => {
  const expense = await PersonalExpense.findOne({ _id: expenseId, owner: userId });
  if (!expense) throw ApiError.notFound('Expense not found');
  return expense;
};

// Whether an id is a personal expense of this person. Routes shared with group
// expenses ask this first.
const ownedBy = (expenseId, userId) => PersonalExpense.exists({ _id: expenseId, owner: userId });
const anyWithId = (expenseId) => PersonalExpense.exists({ _id: expenseId });

/**
 * The repeat as stored: the day it comes back, where the owner is, and when
 * the next copy is due. The first copy comes in the month after the
 * expense's own, which is that month's turn already.
 */
const repeatFor = (wanted, date, tz) => {
  if (!wanted) return null;
  const zone = zoneOf(tz);
  const day = wanted.dayOfMonth ?? new Date(wallClock(new Date(date), zone)).getUTCDate();
  const monthEnd = monthBounds(monthOf(date, zone), zone).end;
  const after = new Date(Math.max(Date.now(), monthEnd.getTime() - 1));
  return { every: 'month', dayOfMonth: day, tz: zone, nextAt: nextMonthlyRun(day, zone, after) };
};

const createExpense = async (userId, payload, tz) => {
  const date = payload.date ?? new Date();
  const expense = await PersonalExpense.create({
    owner: userId,
    via: payload.via ?? null,
    amount: round2(payload.amount),
    description: payload.description,
    category: payload.category ?? 'general',
    date,
    paidWith: payload.paidWith ?? null,
    note: payload.note ?? '',
    receipt: payload.receipt ?? null,
    repeat: repeatFor(payload.repeat, date, tz),
  });
  spendingService.changed([userId]);
  await budgetService.checkBudgets(userId, { categories: [expense.category], date: expense.date });
  return expense;
};

const listMine = async (userId, { month, tz, offset = 0, limit = 50 }) => {
  const { start, end, month: key } = monthBounds(month, tz);
  const found = await PersonalExpense.find({ owner: userId, date: { $gte: start, $lt: end } })
    .sort({ date: -1, createdAt: -1, _id: -1 })
    .skip(offset)
    .limit(limit + 1);
  return { month: key, expenses: found.slice(0, limit), hasMore: found.length > limit };
};

const getExpense = (expenseId, userId) => findOwn(expenseId, userId);

/**
 * PATCH /expenses/:id for a personal expense. `repeat` on a copy is about the
 * series, so it is applied to the expense it was copied from while that
 * still exists (spec 3.5); everything else changes only this one.
 */
const updateExpense = async (expenseId, userId, payload, tz) => {
  const expense = await findOwn(expenseId, userId);
  const before = { category: expense.category, date: expense.date };

  for (const field of ['description', 'category', 'date', 'paidWith', 'note', 'receipt']) {
    if (payload[field] !== undefined) expense[field] = payload[field];
  }
  if (payload.amount !== undefined) expense.amount = round2(payload.amount);

  if (payload.repeat !== undefined) {
    const original = expense.repeatOf
      ? await PersonalExpense.findOne({ _id: expense.repeatOf, owner: userId })
      : null;
    const target = original ?? expense;
    const zone = zoneOf(tz ?? target.repeat?.tz);
    target.repeat = repeatFor(payload.repeat, target.date, zone);
    if (target !== expense) await target.save();
  }

  await expense.save();
  spendingService.changed([userId]);
  // The old month and category went down; the new ones may have gone over.
  await budgetService.checkBudgets(userId, { categories: [expense.category, before.category], date: expense.date });
  return expense;
};

const deleteExpense = async (expenseId, userId) => {
  const expense = await findOwn(expenseId, userId);
  await expense.deleteOne();
  spendingService.changed([userId]);
};

// GET /expenses/repeating: the active repeats, for managing them and the insight.
const listRepeating = (userId) =>
  PersonalExpense.find({ owner: userId, repeat: { $ne: null } }).sort({ 'repeat.dayOfMonth': 1, createdAt: 1 });

/**
 * The sweep's part: makes the copy that is due for one repeating expense and
 * moves `nextAt` on a month. Claimed in one step, so two server instances
 * never both make it. Returns the copy, or null when there was nothing to do.
 */
const runRepeat = async (due, now = new Date()) => {
  const next = nextMonthlyRun(due.repeat.dayOfMonth, due.repeat.tz, due.repeat.nextAt);
  const original = await PersonalExpense.findOneAndUpdate(
    { _id: due._id, 'repeat.nextAt': due.repeat.nextAt },
    { $set: { 'repeat.nextAt': next } },
    { new: false }
  );
  if (!original?.repeat) return null;
  // Dated its own day. A month missed while the server was down still gets
  // its copy on a later pass, each one dated the day it was due.
  const copyDate = new Date(Math.min(original.repeat.nextAt.getTime(), now.getTime()));
  const copy = await PersonalExpense.create({
    owner: original.owner,
    amount: original.amount,
    description: original.description,
    category: original.category,
    date: copyDate,
    paidWith: original.paidWith,
    note: original.note,
    receipt: null,
    repeat: null,
    repeatOf: original._id,
  });
  spendingService.changed([original.owner]);
  await budgetService.checkBudgets(original.owner, { categories: [copy.category], date: copy.date });
  return copy;
};

const sweepRepeats = async (now = new Date()) => {
  const due = await PersonalExpense.find({ 'repeat.nextAt': { $lte: now } })
    .select('repeat')
    .limit(200)
    .lean();
  let made = 0;
  for (const expense of due) {
    try {
      // eslint-disable-next-line no-await-in-loop
      if (await runRepeat(expense, now)) made += 1;
    } catch (err) {
      console.error(`[spending] repeat ${expense._id} failed:`, err.message);
    }
  }
  return made;
};

module.exports = {
  ownedBy,
  anyWithId,
  createExpense,
  listMine,
  getExpense,
  updateExpense,
  deleteExpense,
  listRepeating,
  runRepeat,
  sweepRepeats,
  repeatFor,
};
