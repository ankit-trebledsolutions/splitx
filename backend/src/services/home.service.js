const Group = require('../models/Group');
const Expense = require('../models/Expense');
const Task = require('../models/Task');
const balanceService = require('./balance.service');
const { shareOf } = require('../utils/debts');
const spendingService = require('./spending.service');
const taskService = require('./task.service');
const reminderService = require('./reminder.service');
const { percentOf } = require('../utils/spendingRules');

const RECENT_LIMIT = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * What is still outstanding for the user across every group they belong to:
 * the sum of what each group's Balances card says (balance.service), so Home,
 * the Groups tab and the Expenses tab always agree.
 */
const computeBalance = async (userId, groups) => {
  const debts = await balanceService.debtsForGroups(groups);
  let youOwe = 0;
  let owedToYou = 0;
  let groupCount = 0;
  for (const groupDebts of debts.values()) {
    const share = shareOf(groupDebts, userId);
    youOwe += share.youOwe;
    owedToYou += share.owedToYou;
    if (share.youOwe || share.owedToYou) groupCount += 1;
  }
  return {
    net: round2(owedToYou - youOwe),
    youOwe: round2(youOwe),
    owedToYou: round2(owedToYou),
    groupCount,
  };
};

// Trips with a start date that have not finished yet, soonest first.
const upcomingTrips = (groups, now) =>
  groups
    .filter((g) => g.groupType === 'trip' && g.startDate)
    .map((g) => {
      const start = g.startDate.getTime();
      const endDate = new Date(start + ((g.totalDays ?? 1) - 1) * DAY_MS);
      return {
        _id: g._id,
        name: g.name,
        location: g.location,
        destination: g.destination ?? null,
        startDate: g.startDate,
        endDate,
        memberCount: g.members.length,
        status: start > now ? 'not-started' : 'active',
      };
    })
    // Keep a trip through the end of its last day.
    .filter((t) => t.endDate.getTime() + DAY_MS > now)
    .sort((a, b) => a.startDate - b.startDate);

const recentExpenses = async (userId, groupIds) => {
  const expenses = await Expense.find({ group: { $in: groupIds } })
    .sort({ date: -1, createdAt: -1 })
    .limit(RECENT_LIMIT)
    .populate('paidBy', 'name')
    .populate('group', 'name')
    .lean();

  return expenses.map((e) => {
    const paidByMe = Boolean(e.paidBy?._id.equals(userId));
    const mySplit = e.splits.find((s) => s.user.equals(userId));
    // "Settled" means nothing is outstanding for the user on this expense.
    const settled = paidByMe
      ? e.splits.every((s) => s.settled || s.user.equals(userId))
      : !mySplit || mySplit.settled;
    const owedToYou = paidByMe
      ? round2(e.splits.reduce((sum, s) => (s.settled || s.user.equals(userId) ? sum : sum + s.amount), 0))
      : 0;
    return {
      _id: e._id,
      description: e.description,
      category: e.category,
      amount: e.amount,
      date: e.date,
      group: e.group,
      paidBy: e.paidBy,
      paidByMe,
      yourShare: mySplit?.amount ?? 0,
      owedToYou,
      settled,
    };
  });
};

const recentTasks = (groupIds) =>
  Task.find({ group: { $in: groupIds } })
    .sort({ createdAt: -1 })
    .limit(RECENT_LIMIT)
    .select('title priority dueAt status group createdAt')
    .populate('group', 'name groupType')
    .lean();

/**
 * The Home "My spending" card (spec 3.9): this month's total, last month's,
 * the top five categories for the colour bar, and the budget closest to its
 * limit for the 🎯 button.
 */
const spendingCard = async (userId, tz) => {
  const summary = await spendingService.monthSummary(userId, { tz });
  const budgeted = summary.byCategory
    .filter((row) => row.budget)
    .map((row) => ({ category: row.category, percent: percentOf(row.total, row.budget) }))
    .sort((a, b) => b.percent - a.percent);
  return {
    month: summary.month,
    total: summary.total,
    previousMonthTotal: summary.previousMonthTotal,
    byCategory: summary.byCategory.slice(0, 5).map(({ category, total }) => ({ category, total })),
    nearestBudget: budgeted[0] ?? null,
  };
};

// The "Today" card: how many open tasks My Day has, and the first three.
const todayCard = async (userId, tz) => {
  const { tasks } = await taskService.myDay(userId, tz);
  const open = tasks.filter((task) => task.status === 'open');
  return { count: open.length, tasks: open.slice(0, 3) };
};

// The next reminder that will ring on this person's phone.
const nextReminderOf = async (userId) => {
  const now = Date.now();
  const next = (await reminderService.listMine(userId))
    .filter((r) => !r.earlyOf && r.enabled && r.rings && new Date(r.remindAt).getTime() > now)
    .sort((a, b) => new Date(a.remindAt) - new Date(b.remindAt))[0];
  if (!next) return null;
  return {
    _id: next._id,
    title: next.title,
    remindAt: next.remindAt,
    group: next.group ?? null,
    groupName: next.groupName ?? null,
    task: next.task ?? null,
    repeat: next.repeat ?? null,
  };
};

// Home must open even if one of the new cards cannot be worked out.
const orNull = (promise, what) =>
  promise.catch((err) => {
    console.error(`[home] ${what} failed:`, err.message);
    return null;
  });

const getHome = async (userId, { tz } = {}) => {
  const groups = await Group.find({ members: userId })
    .select('name groupType totalDays startDate location destination members simplifyDebts')
    .lean();
  const groupIds = groups.map((g) => g._id);

  const [balance, tasks, expenses, spending, today, nextReminder] = await Promise.all([
    computeBalance(userId, groups),
    recentTasks(groupIds),
    recentExpenses(userId, groupIds),
    orNull(spendingCard(userId, tz), 'spending'),
    orNull(todayCard(userId, tz), 'today'),
    orNull(nextReminderOf(userId), 'next reminder'),
  ]);

  return {
    balance,
    upcomingTrips: upcomingTrips(groups, Date.now()),
    tasks,
    recentExpenses: expenses,
    groupCount: groups.length,
    spending,
    today,
    nextReminder,
  };
};

module.exports = { getHome };
