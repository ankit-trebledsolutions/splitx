const mongoose = require('mongoose');
const Expense = require('../models/Expense');
const Group = require('../models/Group');
const User = require('../models/User');
const PersonalExpense = require('../models/PersonalExpense');
const SpendingOverride = require('../models/SpendingOverride');
const SpendingShare = require('../models/SpendingShare');
const Budget = require('../models/Budget');
const ApiError = require('../utils/ApiError');
const realtime = require('../realtime/socket');
const {
  spendingCategory,
  monthBounds,
  monthOf,
  shiftMonth,
  round2,
  zoneOf,
} = require('../utils/spendingRules');

/**
 * "My spending" (spec 3.3): what one person spent in a month.
 *
 *  1. every personal ("Just me") expense of theirs: the full amount;
 *  2. their share of every group expense, in every group they are or were in,
 *     whoever paid it: only their split, never the whole bill;
 *  3. not settle-up payments: those move money between people, they are not
 *     spending (they live in Payment and are never read here);
 *  4. shares of a group that was deleted keep counting (SpendingShare).
 *
 * A group share counts under the expense's category unless the person changed
 * it just for themselves (SpendingOverride). Everything here is about the
 * asker only: nothing is ever read on behalf of someone else.
 */

const asId = (id) => new mongoose.Types.ObjectId(String(id));

// Shares of live group expenses in [start, end), plain.
const groupSharesIn = async (userId, start, end) => {
  const me = asId(userId);
  const expenses = await Expense.find({ 'splits.user': me, date: { $gte: start, $lt: end } })
    .select('description amount date category group paidBy splits createdAt')
    .lean();
  return expenses
    .map((e) => {
      const mine = (e.splits ?? []).find((s) => String(s.user) === String(me));
      return mine && mine.amount > 0 ? { expense: e, share: mine.amount } : null;
    })
    .filter(Boolean);
};

/**
 * Every item that counts for this person in [start, end), newest first, in
 * the shape GET /spending/items returns. `withNames` also looks up the payer's
 * name (the list shows "Aman paid"); totals do not need it.
 */
const itemsIn = async (userId, start, end, { withNames = true } = {}) => {
  const [personal, shares, archived] = await Promise.all([
    PersonalExpense.find({ owner: userId, date: { $gte: start, $lt: end } })
      .select('description amount date category paidWith createdAt')
      .lean(),
    groupSharesIn(userId, start, end),
    SpendingShare.find({ user: userId, date: { $gte: start, $lt: end } }).lean(),
  ]);

  const expenseIds = [...shares.map((s) => s.expense._id), ...archived.map((a) => a.expense)];
  const groupIds = [...new Set(shares.map((s) => String(s.expense.group)))];
  const payerIds = withNames ? [...new Set(shares.map((s) => String(s.expense.paidBy)))] : [];
  const [overrides, groups, payers] = await Promise.all([
    expenseIds.length
      ? SpendingOverride.find({ user: userId, expense: { $in: expenseIds } }).select('expense category').lean()
      : [],
    groupIds.length ? Group.find({ _id: { $in: groupIds } }).select('name groupType').lean() : [],
    payerIds.length ? User.find({ _id: { $in: payerIds } }).select('name').lean() : [],
  ]);
  const overrideOf = new Map(overrides.map((o) => [String(o.expense), o.category]));
  const groupOf = new Map(groups.map((g) => [String(g._id), g]));
  const payerOf = new Map(payers.map((p) => [String(p._id), p]));

  const items = [
    ...personal.map((e) => ({
      kind: 'personal',
      expenseId: e._id,
      description: e.description,
      date: e.date,
      amount: round2(e.amount),
      category: spendingCategory(e.category),
      paidWith: e.paidWith ?? null,
      group: null,
      _sortAt: e.createdAt,
    })),
    ...shares.map(({ expense: e, share }) => {
      const group = groupOf.get(String(e.group));
      const payer = payerOf.get(String(e.paidBy));
      return {
        kind: 'group',
        expenseId: e._id,
        description: e.description,
        date: e.date,
        amount: round2(share),
        fullAmount: round2(e.amount),
        category: spendingCategory(overrideOf.get(String(e._id)) ?? e.category),
        ...(withNames ? { paidBy: payer ? { _id: payer._id, name: payer.name } : null } : {}),
        group: group
          ? { _id: group._id, name: group.name, groupType: group.groupType ?? 'trip' }
          : { _id: e.group, name: 'Deleted group', groupType: null },
        _sortAt: e.createdAt,
      };
    }),
    ...archived.map((a) => ({
      kind: 'group',
      expenseId: a.expense,
      description: a.description,
      date: a.date,
      amount: round2(a.amount),
      fullAmount: a.fullAmount == null ? null : round2(a.fullAmount),
      category: spendingCategory(overrideOf.get(String(a.expense)) ?? a.category),
      ...(withNames ? { paidBy: a.paidByName ? { _id: null, name: a.paidByName } : null } : {}),
      group: { _id: a.groupId, name: a.groupName || 'Deleted group', groupType: a.groupType ?? null, deleted: true },
      _sortAt: a.createdAt,
    })),
  ];

  items.sort(
    (a, b) =>
      new Date(b.date) - new Date(a.date) ||
      new Date(b._sortAt ?? 0) - new Date(a._sortAt ?? 0) ||
      String(b.expenseId).localeCompare(String(a.expenseId))
  );
  return items.map(({ _sortAt, ...item }) => item);
};

const sumOf = (items) => round2(items.reduce((sum, item) => sum + item.amount, 0));

const totalIn = async (userId, start, end) => sumOf(await itemsIn(userId, start, end, { withNames: false }));

/**
 * One category's total for this person in a month: what a budget check needs.
 */
const categoryTotal = async (userId, category, month, tz) => {
  const { start, end } = monthBounds(month, tz);
  const items = await itemsIn(userId, start, end, { withNames: false });
  return sumOf(items.filter((item) => item.category === spendingCategory(category)));
};

/**
 * GET /spending: the month's total, its two halves, last month's total for
 * the comparison, and every category with its budget, biggest first.
 */
const monthSummary = async (userId, { month, tz } = {}) => {
  const bounds = monthBounds(month, tz);
  const prev = monthBounds(shiftMonth(bounds.month, -1), bounds.tz);
  const [items, previousMonthTotal, budget] = await Promise.all([
    itemsIn(userId, bounds.start, bounds.end, { withNames: false }),
    totalIn(userId, prev.start, prev.end),
    Budget.findOne({ user: userId }).select('budgets').lean(),
  ]);
  const limits = new Map((budget?.budgets ?? []).map((b) => [spendingCategory(b.category), b.limit]));

  const byKey = new Map();
  for (const item of items) {
    const row =
      byKey.get(item.category) ??
      { category: item.category, total: 0, personal: 0, groupShare: 0, groups: new Map() };
    row.total += item.amount;
    if (item.kind === 'personal') row.personal += item.amount;
    else {
      row.groupShare += item.amount;
      const key = String(item.group?._id ?? item.group?.name);
      const group = row.groups.get(key) ?? { _id: item.group?._id ?? null, name: item.group?.name, amount: 0 };
      group.amount += item.amount;
      row.groups.set(key, group);
    }
    byKey.set(item.category, row);
  }

  const byCategory = [...byKey.values()]
    .map((row) => {
      const topGroups = [...row.groups.values()]
        .map((g) => ({ ...g, amount: round2(g.amount) }))
        .sort((a, b) => b.amount - a.amount);
      return {
        category: row.category,
        total: round2(row.total),
        personal: round2(row.personal),
        groupShare: round2(row.groupShare),
        budget: limits.get(row.category) ?? null,
        ...(topGroups.length ? { topGroups } : {}),
      };
    })
    .sort((a, b) => b.total - a.total || a.category.localeCompare(b.category));

  const personal = sumOf(items.filter((i) => i.kind === 'personal'));
  const groupShare = sumOf(items.filter((i) => i.kind === 'group'));
  return {
    month: bounds.month,
    total: round2(personal + groupShare),
    personal,
    groupShare,
    previousMonthTotal,
    byCategory,
  };
};

/**
 * GET /spending/items: one list mixing both kinds, newest first, a page at a
 * time. `category` (optional) and `kind` (all, personal, group) filter it.
 */
const monthItems = async (userId, { month, tz, category, kind = 'all', offset = 0, limit = 50 } = {}) => {
  const bounds = monthBounds(month, tz);
  let items = await itemsIn(userId, bounds.start, bounds.end);
  if (category) items = items.filter((item) => item.category === spendingCategory(category));
  if (kind === 'personal' || kind === 'group') items = items.filter((item) => item.kind === kind);
  const page = items.slice(offset, offset + limit);
  return { month: bounds.month, items: page, hasMore: items.length > offset + limit };
};

/**
 * GET /spending/trends: the last `months` months' totals, oldest first, the
 * average month, and what repeats every month before anything else is spent.
 *
 * The average is over the finished months that had any spending (a month the
 * person had not started using Daizo would drag it down; the month still under
 * way is not finished). With none of those yet, it is this month's total.
 */
const trends = async (userId, { months = 6, tz } = {}) => {
  const zone = zoneOf(tz);
  const current = monthBounds(null, zone);
  const keys = [];
  for (let i = months - 1; i >= 0; i -= 1) keys.push(shiftMonth(current.month, -i));
  const first = monthBounds(keys[0], zone);
  const items = await itemsIn(userId, first.start, current.end, { withNames: false });

  const totals = new Map(keys.map((key) => [key, 0]));
  for (const item of items) {
    const key = monthOf(item.date, zone);
    if (totals.has(key)) totals.set(key, totals.get(key) + item.amount);
  }
  const series = keys.map((key) => ({ month: key, total: round2(totals.get(key)) }));
  const finished = series.filter((m) => m.month !== current.month && m.total > 0);
  const average = finished.length
    ? round2(finished.reduce((sum, m) => sum + m.total, 0) / finished.length)
    : round2(totals.get(current.month) ?? 0);

  const repeating = await PersonalExpense.find({ owner: userId, repeat: { $ne: null } }).select('amount').lean();
  return {
    months: series,
    average,
    repeatingMonthly: round2(repeating.reduce((sum, e) => sum + e.amount, 0)),
  };
};

/**
 * Screen 6 for a group expense: what of it counts for the asker, and under
 * which category. `myShare` is 0 when they are not one of the people it was
 * split between.
 */
const myShareOf = async (expense, userId) => {
  const mine = (expense.splits ?? []).find((s) => String(s.user?._id ?? s.user) === String(userId));
  const override = await SpendingOverride.findOne({ user: userId, expense: expense._id }).select('category').lean();
  return {
    myShare: round2(mine?.amount ?? 0),
    myCategory: spendingCategory(override?.category ?? expense.category),
  };
};

/**
 * "Change the category just for you". Only for a group expense the asker has
 * a share of; anything else is answered as not found. Setting it back to the
 * expense's own category removes the override. Returns the months and
 * categories whose totals moved, for the budget check.
 */
const setCategoryOverride = async (userId, expenseId, category) => {
  const live = await Expense.findById(expenseId).select('category date splits').lean();
  const archived = live ? null : await SpendingShare.findOne({ user: userId, expense: expenseId }).lean();
  const hasShare = live
    ? (live.splits ?? []).some((s) => String(s.user) === String(userId) && s.amount > 0)
    : Boolean(archived);
  if (!hasShare) throw ApiError.notFound('Expense not found');

  const own = live?.category ?? archived.category;
  const before = await SpendingOverride.findOne({ user: userId, expense: expenseId }).select('category').lean();
  if (spendingCategory(category) === spendingCategory(own)) {
    await SpendingOverride.deleteOne({ user: userId, expense: expenseId });
  } else {
    await SpendingOverride.updateOne(
      { user: userId, expense: expenseId },
      { $set: { category } },
      { upsert: true }
    );
  }
  realtime.emitToUser(String(userId), 'spending:changed', {});
  return {
    date: live?.date ?? archived.date,
    from: spendingCategory(before?.category ?? own),
    myCategory: spendingCategory(category),
  };
};

/**
 * Copies shares of group expenses that are about to be deleted into each
 * person's own spending record (SpendingShare), so what they spent keeps
 * counting, under the group's last name. `except` is someone whose shares are
 * not kept (an account being deleted).
 */
const archiveShares = async (filter, { except = null } = {}) => {
  const expenses = await Expense.find(filter).select('description amount date category paidBy splits group').lean();
  if (!expenses.length) return 0;
  const [payers, groups] = await Promise.all([
    User.find({ _id: { $in: [...new Set(expenses.map((e) => String(e.paidBy)))] } }).select('name').lean(),
    Group.find({ _id: { $in: [...new Set(expenses.map((e) => String(e.group)))] } }).select('name groupType').lean(),
  ]);
  const payerName = new Map(payers.map((p) => [String(p._id), p.name]));
  const groupOf = new Map(groups.map((g) => [String(g._id), g]));
  const rows = expenses.flatMap((e) =>
    (e.splits ?? [])
      .filter((s) => s.amount > 0 && String(s.user) !== String(except))
      .map((s) => ({
        user: s.user,
        expense: e._id,
        description: e.description,
        date: e.date ?? new Date(),
        amount: s.amount,
        fullAmount: e.amount,
        category: e.category ?? 'general',
        paidByName: payerName.get(String(e.paidBy)) ?? null,
        groupId: e.group,
        groupName: groupOf.get(String(e.group))?.name || 'Deleted group',
        groupType: groupOf.get(String(e.group))?.groupType ?? null,
      }))
  );
  if (!rows.length) return 0;
  // ordered: false, so one already copied (a retried delete) does not stop the rest.
  await SpendingShare.insertMany(rows, { ordered: false }).catch((err) => {
    if (err?.code !== 11000 && !err?.writeErrors) throw err;
  });
  return rows.length;
};

// Just before a group is deleted, with its expenses.
const archiveGroupShares = (group) => archiveShares({ group: group._id });

// Tell someone's open screens that their spending moved.
const changed = (userIds) => {
  for (const id of new Set(userIds.map(String))) realtime.emitToUser(id, 'spending:changed', {});
};

module.exports = {
  itemsIn,
  categoryTotal,
  monthSummary,
  monthItems,
  trends,
  myShareOf,
  setCategoryOverride,
  archiveShares,
  archiveGroupShares,
  changed,
};
