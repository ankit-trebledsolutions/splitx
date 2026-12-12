const mongoose = require('mongoose');
const Expense = require('../models/Expense');
const Payment = require('../models/Payment');
const User = require('../models/User');
const ApiError = require('../utils/ApiError');
const { money } = require('../utils/money');
const groupService = require('./group.service');
const balanceService = require('./balance.service');
const messageService = require('./message.service');
const notificationService = require('./notification.service');
const spendingService = require('./spending.service');
const budgetService = require('./budget.service');

// Everyone with a share of it: their My spending moved.
const sharersOf = (expense) =>
  (expense.splits ?? []).filter((s) => s.amount > 0).map((s) => String(s.user?._id ?? s.user));

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Builds the splits array. splitType:
 *  - "equal": amount divided across participants (remainder cents go to the first).
 *  - "exact": caller provides [{ user, amount }] summing to the total.
 */
const assertNoRepeats = (userIds) => {
  const seen = new Set();
  for (const id of userIds) {
    const key = String(id);
    // Settling finds a person's share by their id, so a second share for the
    // same person could never be settled, and would keep them from leaving the
    // group or deleting their account.
    if (seen.has(key)) throw ApiError.badRequest('Each person can appear in an expense only once');
    seen.add(key);
  }
};

const buildSplits = (amount, splitType, participants, exactSplits) => {
  if (splitType === 'exact') {
    assertNoRepeats((exactSplits ?? []).map((s) => s.user));
    if (!exactSplits?.length) throw ApiError.badRequest('Exact splits are required');
    const total = exactSplits.reduce((sum, s) => sum + s.amount, 0);
    if (Math.abs(total - amount) >= 0.01) {
      throw ApiError.badRequest('Exact splits must add up to the total amount');
    }
    return exactSplits.map((s) => ({ user: s.user, amount: round2(s.amount) }));
  }

  if (!participants?.length) throw ApiError.badRequest('Participants are required');
  assertNoRepeats(participants);
  const share = Math.floor((amount / participants.length) * 100) / 100;
  const splits = participants.map((user) => ({ user, amount: share }));
  splits[0].amount = round2(splits[0].amount + (amount - share * participants.length));
  return splits;
};

const createExpense = async (userId, groupId, payload) => {
  const group = await groupService.getGroupForMember(groupId, userId);
  const memberIds = new Set(group.members.map((m) => m._id.toString()));

  const { description, amount, paidBy, splitType = 'equal', participants, splits, category, date } = payload;

  if (!memberIds.has(paidBy)) throw ApiError.badRequest('Payer must be a group member');

  const builtSplits = buildSplits(amount, splitType, participants, splits);
  for (const split of builtSplits) {
    if (!memberIds.has(split.user.toString())) {
      throw ApiError.badRequest('All split participants must be group members');
    }
  }

  const expense = await Expense.create({
    group: groupId,
    description,
    amount: round2(amount),
    paidBy,
    splits: builtSplits,
    category,
    date,
    createdBy: userId,
    receipt: payload.receipt ?? null,
    via: payload.via ?? null,
  });

  await expense.populate([
    { path: 'paidBy', select: 'name avatar' },
    { path: 'splits.user', select: 'name avatar' },
  ]);

  // Surface the new expense as a card in the group chat.
  await messageService.postActivity({
    groupId,
    senderId: userId,
    type: 'expense',
    text: expense.description,
    expense: expense._id,
    via: expense.via,
  });

  await notificationService.notifyGroup({
    groupId,
    actorId: userId,
    type: 'expense',
    title: 'Expense Added',
    // Each member reads the amount in their own currency.
    body: (currency) =>
      `An expense of ${money(expense.amount, currency)} for ${expense.description} was added by ${expense.paidBy.name}.`,
    amount: -expense.amount,
    entityId: expense._id,
  });

  // Each person's share counts in their own spending, and may push them over
  // a budget (spec 3.6).
  const sharers = sharersOf(expense);
  spendingService.changed(sharers);
  await budgetService.checkMany(sharers, { categories: [expense.category], date: expense.date });

  return expense;
};

const getExpenseForMember = async (expenseId, userId) => {
  const expense = await Expense.findById(expenseId)
    .populate('paidBy', 'name avatar')
    .populate('createdBy', 'name avatar')
    .populate('splits.user', 'name avatar')
    .populate('group', 'name groupType');
  if (!expense) throw ApiError.notFound('Expense not found');
  await groupService.getGroupForMember(expense.group._id, userId);
  // Screen 6: "₹600 counts in your spending as Food". Only the asker's own.
  const { myShare, myCategory } = await spendingService.myShareOf(expense, userId);
  return Object.assign(expense.toJSON(), { myShare, myCategory });
};

/**
 * Marks one participant's share as settled. Anyone in the group may settle
 * their own share; the payer may settle anyone's.
 */
const settleSplit = async (expenseId, userId, targetUserId) => {
  const expense = await Expense.findById(expenseId);
  if (!expense) throw ApiError.notFound('Expense not found');
  await groupService.getGroupForMember(expense.group, userId);

  const target = targetUserId ?? userId.toString();
  if (target !== userId.toString() && !expense.paidBy.equals(userId)) {
    throw ApiError.forbidden('Only the payer can settle someone else’s share');
  }

  const split = expense.splits.find((s) => s.user.equals(target));
  if (!split) throw ApiError.badRequest('That member has no share in this expense');
  if (split.settled) throw ApiError.conflict('That share is already settled');

  split.settled = true;
  split.settledAt = new Date();
  await expense.save();
  await balanceService.reconcile(expense.group);

  // Paid: the notification asking for it goes, for everyone once nobody owes
  // anything on it.
  const paidInFull = expense.splits.every((s) => s.settled || s.user.equals(expense.paidBy));
  await notificationService.clearForExpense(expense._id, paidInFull ? null : [split.user]);

  return expense.populate([
    { path: 'paidBy', select: 'name avatar' },
    { path: 'splits.user', select: 'name avatar' },
  ]);
};

/**
 * Takes back "paid" on an expense: a share marked settled that was not paid
 * after all goes back to owing, as it was before. The payer, or whoever added
 * the expense, reopens every paid share; anyone else only their own.
 *
 * A share closed because a payment from the Balances card squared the group
 * (balance.service reconcile, which stamps the share and the payment with the
 * same time) stays closed: that payment is what says it was paid, and opening
 * the share again would count the debt twice.
 */
const reopenExpense = async (expenseId, userId) => {
  const expense = await Expense.findById(expenseId);
  if (!expense) throw ApiError.notFound('Expense not found');
  await groupService.getGroupForMember(expense.group, userId);

  const manager = expense.paidBy.equals(userId) || expense.createdBy.equals(userId);
  const paid = expense.splits.filter(
    (s) => s.settled && !s.user.equals(expense.paidBy) && (manager || s.user.equals(userId))
  );
  if (!paid.length) {
    throw ApiError.conflict(
      manager ? 'Nobody has paid their share of this expense' : 'Your share of this expense is not marked paid'
    );
  }

  const stamps = paid.filter((s) => s.settledAt).map((s) => s.settledAt);
  const squared = stamps.length
    ? await Payment.find({ group: expense.group, closed: true, closedAt: { $in: stamps } }).select('closedAt').lean()
    : [];
  const squaredAt = new Set(squared.map((p) => new Date(p.closedAt).getTime()));
  const reopened = paid.filter((s) => !(s.settledAt && squaredAt.has(new Date(s.settledAt).getTime())));
  if (!reopened.length) {
    throw ApiError.conflict(
      'These shares were squared by a payment on the Balances card. That payment is what marks them paid.'
    );
  }

  for (const split of reopened) {
    split.settled = false;
    split.settledAt = null;
  }
  await expense.save();

  // Paying took their notification away; owing again brings one back.
  const others = reopened.filter((s) => !s.user.equals(userId));
  if (others.length) {
    const actor = await User.findById(userId).select('name');
    await Promise.all(
      others.map((s) =>
        notificationService.notifyUser({
          userId: s.user,
          groupId: expense.group,
          entityId: expense._id,
          type: 'expense',
          title: 'Expense Reopened',
          body: (currency) =>
            `${actor?.name ?? 'Someone'} reopened "${expense.description}". Your share of ${money(s.amount, currency)} is open again.`,
        })
      )
    );
  }

  return expense.populate([
    { path: 'paidBy', select: 'name avatar' },
    { path: 'splits.user', select: 'name avatar' },
  ]);
};

// What the list shows of each person, and the same JSON (User#toJSON) that
// populating them gave.
// Other people as every member may see them (Rishi's privacy brief, Dec 2026):
// name and photo, never their email or phone number.
const PERSON_FIELDS = 'name avatar';
const NEWEST_FIRST = { date: -1, createdAt: -1, _id: -1 };

// Each person's JSON made once and shared by every expense and share they are
// in. Someone whose account is gone comes out as null, as populate gave.
const peopleById = async (ids) => {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  const people = await User.find({ _id: { $in: unique } }).select(PERSON_FIELDS);
  return new Map(people.map((p) => [String(p._id), p.toJSON()]));
};

// A plain (lean) document skips the schema's defaults. These are the ones an
// older expense can be missing, so the app keeps getting every field.
const withPeople = (expense, people) => {
  const person = (id) => (id ? people.get(String(id)) ?? null : null);
  return {
    ...expense,
    category: expense.category ?? 'general',
    date: expense.date ?? new Date(),
    receipt: expense.receipt ?? null,
    paidBy: person(expense.paidBy),
    splits: (expense.splits ?? []).map((s) => ({
      ...s,
      settled: s.settled ?? false,
      settledAt: s.settledAt ?? null,
      user: person(s.user),
    })),
  };
};

/**
 * The Expenses tab's header for one member, over the whole group: the total
 * spent (summed by the database, so a list read a page at a time can still
 * show it), what they owe and are owed, and the Balances card's who-owes-whom
 * with the group's Simplify debts setting (group.service balanceSheet). The
 * tiles and the card come from the same debts, so they always agree.
 */
const expenseTotals = async (group, userId) => {
  const [[spent = { sum: 0, count: 0 }], sheet] = await Promise.all([
    Expense.aggregate([
      { $match: { group: new mongoose.Types.ObjectId(String(group._id)) } },
      { $group: { _id: null, sum: { $sum: '$amount' }, count: { $sum: 1 } } },
    ]),
    groupService.balanceSheet(group, userId),
  ]);
  return {
    count: spent.count,
    spent: round2(spent.sum),
    youOwe: sheet.you.youOwe,
    owedYou: sheet.you.owedToYou,
    simplifyDebts: sheet.simplifyDebts,
    debts: sheet.debts,
  };
};

/**
 * A group's expenses, newest first, with the payer's and every share's name
 * and email.
 *
 * Without `limit` it is the whole list: what app versions from before paging
 * ask for. With `limit` it is one page from `offset`, plus `hasMore`; the
 * first page (offset 0) also carries the group-wide `totals` the Expenses tab
 * shows, which later pages do not repeat.
 *
 * Plain documents and one lookup per person, not Mongoose documents and a
 * populate per expense and share: a 50-member group with 3,000 expenses took
 * seconds of the server's single thread that way, and every other request
 * waited meanwhile.
 */
const listExpenses = async (groupId, userId, { limit, offset = 0 } = {}) => {
  const group = await groupService.getGroupForMember(groupId, userId);

  const query = Expense.find({ group: groupId }).sort(NEWEST_FIRST).lean();
  if (limit) query.skip(offset).limit(limit + 1);
  const withTotals = Boolean(limit) && offset === 0;
  const [found, totals] = await Promise.all([query, withTotals ? expenseTotals(group, userId) : null]);
  const page = limit ? found.slice(0, limit) : found;

  const people = await peopleById(page.flatMap((e) => [e.paidBy, ...(e.splits ?? []).map((s) => s.user)]));
  const expenses = page.map((e) => withPeople(e, people));
  if (!limit) return { expenses };
  return withTotals ? { expenses, hasMore: found.length > limit, totals } : { expenses, hasMore: found.length > limit };
};

// The money of an expense: who paid, how much, and each person's share.
const moneyOf = (paidBy, amount, splits) =>
  JSON.stringify({
    paidBy: String(paidBy),
    amount: round2(amount),
    shares: splits
      .map((s) => [String(s.user?._id ?? s.user), round2(s.amount)])
      .sort(([a], [b]) => a.localeCompare(b)),
  });

/**
 * Changes a group expense, with the same body that made it (PATCH
 * /expenses/:expenseId). Only the person who added it or who paid may.
 *
 * Once someone other than the payer has paid their share, the money (amount,
 * payer, shares) stays as it is: that payment was for those numbers. The
 * description, category and date can still change. To change the money, the
 * payment is undone first (POST /expenses/:id/reopen).
 */
const updateExpense = async (expenseId, userId, payload) => {
  const expense = await Expense.findById(expenseId);
  if (!expense) throw ApiError.notFound('Expense not found');
  const group = await groupService.getGroupForMember(expense.group, userId);
  if (!expense.createdBy.equals(userId) && !expense.paidBy.equals(userId)) {
    throw ApiError.forbidden('Only the person who added this expense or who paid can change it');
  }

  const memberIds = new Set(group.members.map((m) => m._id.toString()));
  const { description, amount, paidBy, splitType = 'equal', participants, splits, category, date } = payload;
  if (!memberIds.has(paidBy)) throw ApiError.badRequest('Payer must be a group member');
  const builtSplits = buildSplits(amount, splitType, participants, splits);
  for (const split of builtSplits) {
    if (!memberIds.has(split.user.toString())) {
      throw ApiError.badRequest('All split participants must be group members');
    }
  }

  const before = { sharers: sharersOf(expense), category: expense.category, description: expense.description };
  const moneyChanged = moneyOf(expense.paidBy, expense.amount, expense.splits) !== moneyOf(paidBy, amount, builtSplits);
  if (moneyChanged) {
    const paid = expense.splits.some((s) => s.settled && !s.user.equals(expense.paidBy));
    if (paid) {
      throw new ApiError(
        409,
        'Someone has already paid their share, so the amount and the split cannot change. Mark it unpaid first, or add a new expense for the difference.',
        { code: 'EXPENSE_HAS_PAYMENTS' }
      );
    }
    expense.amount = round2(amount);
    expense.paidBy = paidBy;
    expense.splits = builtSplits;
  }
  expense.description = description;
  if (category !== undefined) expense.category = category;
  if (date !== undefined) expense.date = date;
  // The bill photo can change even when the money is locked.
  if (payload.receipt !== undefined) expense.receipt = payload.receipt;
  await expense.save();

  await expense.populate([
    { path: 'paidBy', select: 'name avatar' },
    { path: 'splits.user', select: 'name avatar' },
  ]);

  // Its chat card shows the new numbers, in open chats too.
  await messageService.refreshForEntity('expense', expense._id, {
    text: expense.description !== before.description ? expense.description : undefined,
  });

  if (moneyChanged) {
    // Someone taken off it owes nothing on it now: "you owe" goes.
    const after = new Set(sharersOf(expense));
    const dropped = before.sharers.filter((id) => !after.has(id));
    if (dropped.length) await notificationService.clearForExpense(expense._id, dropped);
    await balanceService.reconcile(expense.group);
  }

  // Everyone with a share before or after: their My spending moved, and the
  // new numbers may push someone over a budget.
  const sharers = sharersOf(expense);
  spendingService.changed([...new Set([...before.sharers, ...sharers])]);
  await budgetService.checkMany(sharers, { categories: [expense.category], date: expense.date });

  return expense;
};

const deleteExpense = async (expenseId, userId) => {
  const expense = await Expense.findById(expenseId);
  if (!expense) throw ApiError.notFound('Expense not found');
  await groupService.getGroupForMember(expense.group, userId);
  if (!expense.createdBy.equals(userId) && !expense.paidBy.equals(userId)) {
    throw ApiError.forbidden('Only the payer or creator can delete this expense');
  }
  await messageService.deleteForEntity('expense', expense._id);
  await notificationService.clearForExpense(expense._id);
  await expense.deleteOne();
  await balanceService.reconcile(expense.group);
  spendingService.changed(sharersOf(expense));
};

module.exports = {
  createExpense,
  listExpenses,
  getExpenseForMember,
  settleSplit,
  reopenExpense,
  updateExpense,
  deleteExpense,
};
