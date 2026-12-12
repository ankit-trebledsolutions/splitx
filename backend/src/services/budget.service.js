const Budget = require('../models/Budget');
const pushService = require('./push.service');
const spendingService = require('./spending.service');
const {
  spendingCategory,
  categoryLabel,
  monthOf,
  shiftMonth,
  monthName,
  daysLeftInMonth,
  wallClock,
  zoneOf,
  percentOf,
} = require('../utils/spendingRules');
const { money, userCurrency } = require('../utils/money');
const User = require('../models/User');

// The person's saved currency, for text about their own money.
const currencyOfUser = async (userId) => userCurrency(await User.findById(userId).select('currency').lean());

/**
 * Budgets that ring (spec 3.6, screen 8). A limit per category, a "ring me
 * at" percentage, and the monthly summary. When someone's spending in a
 * category crosses the percentage, and again when it crosses 100%, they get
 * one push for each, per category per month.
 */

const DEFAULTS = { budgets: [], ringAt: 80, monthlySummary: true };

const getBudgets = async (userId) => {
  const doc = await Budget.findOne({ user: userId });
  return doc ? doc.toJSON() : { ...DEFAULTS };
};

/**
 * PUT /budgets replaces them all. One budget per category (the last one sent
 * wins). A budget whose limit changed, or every budget when the ring point
 * changed, may ring again this month.
 */
const putBudgets = async (userId, { budgets, ringAt, monthlySummary }, tz) => {
  const zone = zoneOf(tz);
  const byCategory = new Map();
  for (const b of budgets ?? []) byCategory.set(spendingCategory(b.category), Math.round(b.limit * 100) / 100);
  const next = [...byCategory].map(([category, limit]) => ({ category, limit }));

  const doc = (await Budget.findOne({ user: userId })) ?? new Budget({ user: userId });
  const month = monthOf(new Date(), zone);
  const before = new Map((doc.budgets ?? []).map((b) => [b.category, b.limit]));
  const ringChanged = ringAt !== undefined && ringAt !== doc.ringAt;
  const again = new Set(next.filter((b) => ringChanged || before.get(b.category) !== b.limit).map((b) => b.category));

  doc.budgets = next;
  if (ringAt !== undefined) doc.ringAt = ringAt;
  if (monthlySummary !== undefined) doc.monthlySummary = monthlySummary;
  doc.tz = zone;
  doc.sent = (doc.sent ?? []).filter((s) => s.month === month && !again.has(s.category));
  await doc.save();
  return doc.toJSON();
};

const daysLeftText = (days) => {
  if (days <= 0) return 'Last day of the month.';
  return `${days} day${days === 1 ? '' : 's'} left this month.`;
};

// "Shopping budget" / "You've used 97% (₹3,900 of ₹4,000). 27 days left this month."
const budgetMessage = ({ category, percent, spent, limit, daysLeft, currency }) => ({
  title: `${categoryLabel(category)} budget`,
  body: `You've used ${percent}% (${money(spent, currency)} of ${money(limit, currency)}). ${daysLeftText(daysLeft)}`,
});

/**
 * Which level to ring for now, or null. `levels` are the ring point and 100,
 * `sent` the levels already rung this month. Crossing both at once rings
 * once, for the higher, and both count as rung.
 */
const levelToRing = (percent, levels, sent) => {
  const crossed = levels.filter((level) => percent >= level);
  if (!crossed.length) return null;
  const top = Math.max(...crossed);
  return sent.includes(top) ? null : { level: top, mark: crossed.filter((l) => !sent.includes(l)) };
};

/**
 * Checks this person's budgets for these categories in the month a change
 * happened in. Only the month under way rings: an expense moved to last month
 * cannot push you over this month's budget. Never throws: a failed check must
 * not fail the expense that caused it.
 */
const checkBudgets = async (userId, { categories, date }) => {
  try {
    const doc = await Budget.findOne({ user: userId });
    if (!doc?.budgets?.length) return [];
    const zone = zoneOf(doc.tz);
    const month = monthOf(new Date(), zone);
    if (date && monthOf(date, zone) !== month) return [];

    const wanted = new Set((categories ?? []).map(spendingCategory));
    const levels = [...new Set([doc.ringAt ?? 80, 100])];
    const rung = [];
    for (const budget of doc.budgets) {
      if (!wanted.has(budget.category)) continue;
      // eslint-disable-next-line no-await-in-loop
      const spent = await spendingService.categoryTotal(userId, budget.category, month, zone);
      const percent = percentOf(spent, budget.limit);
      const sent = (doc.sent ?? [])
        .filter((s) => s.month === month && s.category === budget.category)
        .map((s) => s.level);
      const ring = levelToRing(percent, levels, sent);
      if (!ring) continue;

      // Claimed in one step, so two changes at the same moment ring once.
      // eslint-disable-next-line no-await-in-loop
      const claimed = await Budget.updateOne(
        { _id: doc._id, sent: { $not: { $elemMatch: { month, category: budget.category, level: ring.level } } } },
        { $push: { sent: { $each: ring.mark.map((level) => ({ month, category: budget.category, level })) } } }
      );
      if (!claimed.modifiedCount) continue;

      const data = { type: 'budget', category: budget.category, percent, spent, limit: budget.limit, month };
      // eslint-disable-next-line no-await-in-loop
      const currency = await currencyOfUser(userId);
      pushService.sendToUsers([userId], {
        ...budgetMessage({
          category: budget.category,
          percent,
          spent,
          limit: budget.limit,
          daysLeft: daysLeftInMonth(zone),
          currency,
        }),
        data,
      });
      rung.push(data);
    }
    return rung;
  } catch (err) {
    console.error(`[budgets] check failed for ${userId}:`, err.message);
    return [];
  }
};

// A change touching several people (a group expense): each one's own check.
const checkMany = (userIds, change) =>
  Promise.all([...new Set(userIds.map(String))].map((id) => checkBudgets(id, change)));

/**
 * The monthly summary push, on the 1st from 9:00 where the person is (or on
 * the 2nd, if the server was down on the 1st). Only for people who turned it
 * on and who spent something last month: "you spent ₹0" helps nobody.
 */
const SUMMARY_HOUR = 9;

const summaryDue = (doc, now = new Date()) => {
  if (!doc.monthlySummary) return null;
  const zone = zoneOf(doc.tz);
  const wall = new Date(wallClock(now, zone));
  const day = wall.getUTCDate();
  if (day > 2 || (day === 1 && wall.getUTCHours() < SUMMARY_HOUR)) return null;
  const last = shiftMonth(monthOf(now, zone), -1);
  return doc.summarySentFor === last ? null : last;
};

const sendSummary = async (doc, month) => {
  const claimed = await Budget.updateOne(
    { _id: doc._id, summarySentFor: { $ne: month } },
    { $set: { summarySentFor: month } }
  );
  if (!claimed.modifiedCount) return false;
  const summary = await spendingService.monthSummary(doc.user, { month, tz: doc.tz });
  if (!summary.total) return false;
  const top = summary.byCategory[0];
  const currency = await currencyOfUser(doc.user);
  pushService.sendToUsers([doc.user], {
    title: `${monthName(month)} spending`,
    body: `${monthName(month)}: you spent ${money(summary.total, currency)}.${
      top ? ` ${categoryLabel(top.category)} was the biggest.` : ''
    } Tap to see more.`,
    data: { type: 'spending_summary', month },
  });
  return true;
};

const sweepSummaries = async (now = new Date()) => {
  const docs = await Budget.find({ monthlySummary: true }).select('user tz monthlySummary summarySentFor').lean();
  let sent = 0;
  for (const doc of docs) {
    const month = summaryDue(doc, now);
    if (!month) continue;
    try {
      // eslint-disable-next-line no-await-in-loop
      if (await sendSummary(doc, month)) sent += 1;
    } catch (err) {
      console.error(`[budgets] summary failed for ${doc.user}:`, err.message);
    }
  }
  return sent;
};

module.exports = {
  getBudgets,
  putBudgets,
  checkBudgets,
  checkMany,
  sweepSummaries,
  // For the tests.
  budgetMessage,
  levelToRing,
  summaryDue,
};
