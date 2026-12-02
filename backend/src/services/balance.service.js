const Expense = require('../models/Expense');
const Payment = require('../models/Payment');
const { groupDebts, pairwiseDebts, everyoneSquare } = require('../utils/debts');

/**
 * Reads what is still open in some groups (unsettled shares and open
 * payments) and turns it into who owes whom (utils/debts.js), as each group's
 * Simplify debts setting shows it. Two queries however many groups, so the
 * Groups tab and Home can show a balance per group without a request each.
 *
 * This is the one place balances come from: the Groups tab, Home, the
 * Expenses tab's tiles and Balances card, and the rule that you must be
 * settled up before leaving a group all read it.
 */

const openRecords = async (groupIds) => {
  const [expenses, payments] = await Promise.all([
    Expense.find({ group: { $in: groupIds }, 'splits.settled': false })
      .select('group paidBy splits.user splits.amount splits.settled')
      .lean(),
    Payment.find({ group: { $in: groupIds }, closed: false }).select('group from to amount').lean(),
  ]);
  const byGroup = new Map(groupIds.map((id) => [String(id), { expenses: [], payments: [] }]));
  for (const expense of expenses) byGroup.get(String(expense.group))?.expenses.push(expense);
  for (const payment of payments) byGroup.get(String(payment.group))?.payments.push(payment);
  return byGroup;
};

/**
 * Map of group id → [{ from, to, amount }] (ids as strings). `groups` need
 * `_id` and `simplifyDebts`.
 */
const debtsForGroups = async (groups) => {
  if (!groups.length) return new Map();
  const open = await openRecords(groups.map((g) => g._id));
  return new Map(
    groups.map((g) => {
      const { expenses, payments } = open.get(String(g._id));
      return [String(g._id), groupDebts(expenses, payments, Boolean(g.simplifyDebts))];
    })
  );
};

const debtsForGroup = async (group) => (await debtsForGroups([group])).get(String(group._id));

/**
 * Once everyone in a group is square overall, and payments helped get it
 * there, its open shares are marked settled and its payments closed. Payments
 * are what make "square" possible without every share being settled one by
 * one (Ana paid Charlie for Bob's expense); closing them then keeps the
 * expense list's "Settled" marks, and anything still reading shares alone,
 * true to what happened. A group square with no payments in it is left as it
 * is: with Simplify debts off, a ring of people who each owe the next the same
 * amount still shows those debts.
 */
const reconcile = async (groupId) => {
  const { expenses, payments } = (await openRecords([groupId])).get(String(groupId));
  if (!payments.length || !everyoneSquare(pairwiseDebts(expenses, payments))) return false;
  const now = new Date();
  await Expense.updateMany(
    { group: groupId, 'splits.settled': false },
    { $set: { 'splits.$[open].settled': true, 'splits.$[open].settledAt': now } },
    { arrayFilters: [{ 'open.settled': false }] }
  );
  await Payment.updateMany({ group: groupId, closed: false }, { $set: { closed: true, closedAt: now } });
  return true;
};

module.exports = { debtsForGroups, debtsForGroup, reconcile };
