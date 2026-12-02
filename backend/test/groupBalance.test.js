require('../testkit/safeEnv');

/**
 * Who owes whom in a group (utils/debts.js): the Balances card on the
 * Expenses tab, the tiles above it, the balance next to each group on the
 * Groups tab, Home's net balance and the settled-up rule for leaving all read
 * these debts.
 *
 * Only money still outstanding counts: unsettled shares of other members'
 * expenses, and payments recorded from the Balances card. With Simplify debts
 * off, each pair of people is netted against each other. With it on, only
 * each person's overall balance matters, and it is paid in as few payments as
 * the matching finds.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);
const { pairwiseDebts, simplifyDebts, groupDebts, shareOf, everyoneSquare } = require('../src/utils/debts');

const ME = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const OTHER = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const THIRD = 'cccccccccccccccccccccccc';
const FOURTH = 'dddddddddddddddddddddddd';

const expense = (paidBy, splits) => ({
  paidBy,
  splits: splits.map(([user, amount, settled = false]) => ({ user, amount, settled })),
});
const payment = (from, to, amount) => ({ from, to, amount });
const share = (expenses, user, { payments = [], simplify = false } = {}) =>
  shareOf(groupDebts(expenses, payments, simplify), user);

test('a group with no expenses is settled', () => {
  assert.deepEqual(share([], ME), { youOwe: 0, owedToYou: 0, net: 0 });
  assert.deepEqual(pairwiseDebts([], []), []);
});

test('their unsettled share of someone else’s expense is money they owe that person', () => {
  const e = expense(OTHER, [[ME, 50], [OTHER, 50, true]]);
  assert.deepEqual(pairwiseDebts([e]), [{ from: ME, to: OTHER, amount: 50 }]);
  assert.deepEqual(share([e], ME), { youOwe: 50, owedToYou: 0, net: -50 });
});

test('other members’ unsettled shares of their expense are owed to them, one line each', () => {
  const e = expense(ME, [[ME, 40], [OTHER, 30], [THIRD, 20], [FOURTH, 10, true]]);
  assert.deepEqual(pairwiseDebts([e]), [
    { from: OTHER, to: ME, amount: 30 },
    { from: THIRD, to: ME, amount: 20 },
  ]);
  assert.deepEqual(share([e], ME), { youOwe: 0, owedToYou: 50, net: 50 });
});

test('a settled share no longer counts, and their own share of their own expense never does', () => {
  const settled = expense(OTHER, [[ME, 50, true], [OTHER, 50]]);
  const own = expense(ME, [[ME, 50], [OTHER, 50, true]]);
  assert.deepEqual(share([settled, own], ME), { youOwe: 0, owedToYou: 0, net: 0 });
});

test('an expense between two other people never counts for me', () => {
  const e = expense(OTHER, [[OTHER, 50], [THIRD, 50]]);
  assert.deepEqual(share([e], ME), { youOwe: 0, owedToYou: 0, net: 0 });
});

test('two people who owe each other are netted into one debt', () => {
  const dinner = expense(OTHER, [[ME, 20], [OTHER, 20]]);
  const taxi = expense(ME, [[ME, 15], [OTHER, 15], [THIRD, 15]]);
  // I owe OTHER 20 for dinner, OTHER owes me 15 for the taxi: I owe 5.
  assert.deepEqual(pairwiseDebts([dinner, taxi]), [
    { from: THIRD, to: ME, amount: 15 },
    { from: ME, to: OTHER, amount: 5 },
  ]);
  assert.deepEqual(share([dinner, taxi], ME), { youOwe: 5, owedToYou: 15, net: 10 });
});

test('the screenshot: owing two people, simplify off shows both', () => {
  // Sonal (OTHER) and Meenakshi (THIRD) each paid; I owe both.
  const expenses = [
    expense(OTHER, [[ME, 350], [OTHER, 350]]),
    expense(THIRD, [[ME, 1000], [THIRD, 1000]]),
    expense(OTHER, [[ME, 1000], [OTHER, 1000], [THIRD, 1000]]),
    expense(OTHER, [[ME, 500], [OTHER, 500]]),
    expense(ME, [[ME, 50], [OTHER, 50]]),
  ];
  // Meenakshi owes Sonal 1,000 for the third expense, and I owe her 1,000.
  assert.deepEqual(pairwiseDebts(expenses), [
    { from: ME, to: OTHER, amount: 1800 },
    { from: ME, to: THIRD, amount: 1000 },
    { from: THIRD, to: OTHER, amount: 1000 },
  ]);
  // On: Meenakshi is square overall, so I pay Sonal everything.
  assert.deepEqual(simplifyDebts(pairwiseDebts(expenses)), [{ from: ME, to: OTHER, amount: 2800 }]);
  assert.deepEqual(share(expenses, ME, { simplify: true }), { youOwe: 2800, owedToYou: 0, net: -2800 });
  assert.deepEqual(share(expenses, THIRD, { simplify: true }), { youOwe: 0, owedToYou: 0, net: 0 });
});

test('the help page: Ana owes Bob, Bob owes Charlie, simplified Ana pays Charlie', () => {
  const [ana, bob, charlie] = [ME, OTHER, THIRD];
  const expenses = [expense(bob, [[ana, 10], [bob, 0]]), expense(charlie, [[bob, 10], [charlie, 0]])];
  assert.equal(pairwiseDebts(expenses).length, 2);
  assert.deepEqual(groupDebts(expenses, [], true), [{ from: ana, to: charlie, amount: 10 }]);
});

test('simplifying never changes anyone’s overall balance', () => {
  const expenses = [
    expense(ME, [[ME, 30], [OTHER, 30], [THIRD, 30], [FOURTH, 30]]),
    expense(OTHER, [[ME, 12.34], [THIRD, 7.66], [FOURTH, 40]]),
    expense(THIRD, [[OTHER, 25], [FOURTH, 25]]),
    expense(FOURTH, [[ME, 1.01], [OTHER, 2.02]]),
  ];
  const pairwise = groupDebts(expenses, [], false);
  const simplified = groupDebts(expenses, [], true);
  for (const person of [ME, OTHER, THIRD, FOURTH]) {
    assert.equal(shareOf(simplified, person).net, shareOf(pairwise, person).net, person);
  }
  // Four people settle in at most three payments.
  assert.ok(simplified.length <= 3);
  assert.ok(pairwise.length > simplified.length);
});

test('a payment pays down a debt, and settles it exactly', () => {
  const e = expense(OTHER, [[ME, 50], [OTHER, 50]]);
  assert.deepEqual(share([e], ME, { payments: [payment(ME, OTHER, 20)] }), { youOwe: 30, owedToYou: 0, net: -30 });
  const paid = groupDebts([e], [payment(ME, OTHER, 50)], false);
  assert.deepEqual(paid, []);
  assert.equal(everyoneSquare(paid), true);
});

test('paying more than owed leaves the other person owing the rest', () => {
  const e = expense(OTHER, [[ME, 50], [OTHER, 50]]);
  assert.deepEqual(groupDebts([e], [payment(ME, OTHER, 80)], false), [{ from: OTHER, to: ME, amount: 30 }]);
});

test('a simplified payment squares the group, though no share was settled', () => {
  const [ana, bob, charlie] = [ME, OTHER, THIRD];
  const expenses = [expense(bob, [[ana, 10]]), expense(charlie, [[bob, 10]])];
  const payments = [payment(ana, charlie, 10)];
  assert.deepEqual(groupDebts(expenses, payments, true), []);
  // Shown person by person it is a ring, but nobody is owed anything overall,
  // which is what lets the server settle every share and close the payment.
  assert.equal(groupDebts(expenses, payments, false).length, 3);
  assert.equal(everyoneSquare(pairwiseDebts(expenses, payments)), true);
});

test('ids may be ObjectId-like objects or strings', () => {
  const id = (s) => ({ toString: () => s });
  const e = expense(id(OTHER), [[id(ME), 12.5], [id(OTHER), 12.5]]);
  assert.deepEqual(share([e], id(ME)), { youOwe: 12.5, owedToYou: 0, net: -12.5 });
});

test('sums are exact to the cent', () => {
  const e = expense(OTHER, [[ME, 0.1], [THIRD, 0.2], [OTHER, 0.7]]);
  const again = expense(OTHER, [[ME, 0.2], [OTHER, 0.8]]);
  // 0.1 + 0.2 in floating point is 0.30000000000000004.
  assert.deepEqual(share([e, again], ME), { youOwe: 0.3, owedToYou: 0, net: -0.3 });
  assert.deepEqual(share([e, again], ME, { simplify: true }), { youOwe: 0.3, owedToYou: 0, net: -0.3 });
});

test('the same balances always simplify the same way', () => {
  const expenses = [expense(ME, [[OTHER, 10], [THIRD, 10]]), expense(FOURTH, [[OTHER, 10], [THIRD, 10]])];
  const first = groupDebts(expenses, [], true);
  assert.deepEqual(groupDebts([...expenses].reverse(), [], true), first);
});
