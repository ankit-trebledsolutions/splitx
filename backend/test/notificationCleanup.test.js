require('../testkit/safeEnv');

/**
 * 5 Dec fixes on the server side:
 *  - notifications about a task go once it is done (or deleted), and about an
 *    expense once it is paid: when that happens, and when the list is read
 *    (what was settled some other way, or before this existed);
 *  - "Reopen" on an expense takes back a "paid" made by mistake;
 *  - stays are only added to trip and event groups.
 *
 * No database: the model calls are mocked and hand back what a test gives them.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);
const Notification = require('../src/models/Notification');
const Task = require('../src/models/Task');
const Expense = require('../src/models/Expense');
const Payment = require('../src/models/Payment');
const Group = require('../src/models/Group');
const User = require('../src/models/User');
const notificationService = require('../src/services/notification.service');
const expenseService = require('../src/services/expense.service');
const balanceService = require('../src/services/balance.service');
const { assertStayGroup } = require('../src/services/group.service');

const id = (n) => new mongoose.Types.ObjectId(`65b0000000000000000000${String(n).padStart(2, '0')}`);
const ME = id(10);
const ALI = id(11);
const BEA = id(12);
const GROUP = id(50);

// A stand-in for a Mongoose query: builder methods return it, awaiting it gives `result`.
const query = (result) => {
  const q = {};
  for (const name of ['sort', 'skip', 'limit', 'populate', 'select', 'lean']) q[name] = () => q;
  q.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject);
  return q;
};

const note = (n, type, entityId, extra = {}) => ({
  _id: id(80 + n),
  user: ME,
  type,
  entityId,
  title: type,
  ...extra,
});

// ---------------------------------------------------------------- the list

test('the list drops what is done or paid, and deletes it', async (t) => {
  const OPEN_TASK = id(60);
  const DONE_TASK = id(61);
  const GONE_TASK = id(62);
  const OWED = id(70); // I still owe on it
  const MY_SHARE_PAID = id(71); // my share is paid, Bea's is not
  const ALL_PAID = id(72); // everyone but the payer is paid
  const GONE_EXPENSE = id(73);
  const list = [
    note(1, 'task', OPEN_TASK),
    note(2, 'task', DONE_TASK),
    note(3, 'reminder', DONE_TASK),
    note(4, 'task', GONE_TASK),
    note(5, 'expense', OWED),
    note(6, 'expense', MY_SHARE_PAID),
    note(7, 'expense', ALL_PAID),
    note(8, 'expense', GONE_EXPENSE),
    note(9, 'reminder', null), // a plain reminder: not about a task
    note(10, 'member', null),
  ];
  t.mock.method(Notification, 'find', () => query(list));
  t.mock.method(Task, 'find', () =>
    query([
      { _id: OPEN_TASK, status: 'open' },
      { _id: DONE_TASK, status: 'done' },
    ])
  );
  t.mock.method(Expense, 'find', () =>
    query([
      { _id: OWED, paidBy: ALI, splits: [{ user: ALI, settled: false }, { user: ME, settled: false }] },
      {
        _id: MY_SHARE_PAID,
        paidBy: ALI,
        splits: [
          { user: ME, settled: true },
          { user: BEA, settled: false },
        ],
      },
      // The payer's own share never needs paying.
      { _id: ALL_PAID, paidBy: ME, splits: [{ user: ME, settled: false }, { user: ALI, settled: true }] },
    ])
  );
  const deleted = t.mock.method(Notification, 'deleteMany', () => Promise.resolve());

  const shown = await notificationService.listForUser(ME);

  assert.deepEqual(
    shown.map((n) => n._id),
    [list[0]._id, list[4]._id, list[8]._id, list[9]._id]
  );
  assert.equal(deleted.mock.callCount(), 1);
  assert.deepEqual(
    deleted.mock.calls[0].arguments[0]._id.$in.map(String),
    [list[1], list[2], list[3], list[5], list[6], list[7]].map((n) => String(n._id))
  );
});

test('a list with nothing about tasks or expenses reads nothing more', async (t) => {
  const list = [note(1, 'member', null), note(2, 'photo', null)];
  t.mock.method(Notification, 'find', () => query(list));
  const tasks = t.mock.method(Task, 'find', () => query([]));
  const expenses = t.mock.method(Expense, 'find', () => query([]));
  const deleted = t.mock.method(Notification, 'deleteMany', () => Promise.resolve());

  assert.equal((await notificationService.listForUser(ME)).length, 2);
  assert.equal(tasks.mock.callCount(), 0);
  assert.equal(expenses.mock.callCount(), 0);
  assert.equal(deleted.mock.callCount(), 0);
});

// ---------------------------------------------------- clearing as it happens

test('a finished task takes its task and reminder notifications away', async (t) => {
  const deleted = t.mock.method(Notification, 'deleteMany', async () => ({}));
  await notificationService.clearForTask(id(60));
  const filter = deleted.mock.calls[0].arguments[0];
  assert.equal(String(filter.entityId), String(id(60)));
  assert.deepEqual(filter.type.$in, ['task', 'reminder']);
  assert.equal(filter.user, undefined);
});

test('clearing never fails what caused it', async (t) => {
  t.mock.method(Notification, 'deleteMany', async () => {
    throw new Error('db down');
  });
  t.mock.method(console, 'error', () => {});
  await assert.doesNotReject(notificationService.clearForExpense(id(70), [ME]));
});

const expenseDoc = (splits, extra = {}) =>
  Expense.hydrate({
    _id: id(70),
    group: GROUP,
    description: 'Dinner',
    amount: 90,
    paidBy: ALI,
    createdBy: ALI,
    splits,
    ...extra,
  });

const asMember = (t, expense) => {
  t.mock.method(Expense, 'findById', async () => expense);
  t.mock.method(Group, 'findById', () => query({ _id: GROUP, members: [{ _id: ME }, { _id: ALI }, { _id: BEA }] }));
  t.mock.method(Expense.prototype, 'save', async function save() {
    return this;
  });
  t.mock.method(Expense.prototype, 'populate', async function populate() {
    return this;
  });
};

test('paying my share clears my notification; the last share clears everyone’s', async (t) => {
  t.mock.method(balanceService, 'reconcile', async () => false);
  const cleared = t.mock.method(notificationService, 'clearForExpense', async () => {});

  const expense = expenseDoc([
    { user: ALI, amount: 30, settled: false },
    { user: ME, amount: 30, settled: false },
    { user: BEA, amount: 30, settled: false },
  ]);
  asMember(t, expense);

  await expenseService.settleSplit(id(70), ME);
  assert.deepEqual(cleared.mock.calls[0].arguments[1].map(String), [String(ME)]);

  // Bea's is the last one owed (Ali's own share never is).
  await expenseService.settleSplit(id(70), BEA);
  assert.equal(cleared.mock.calls[1].arguments[1], null);
});

// ------------------------------------------------------------------ reopen

const shares = (...paid) => [
  { user: ALI, amount: 30, settled: false },
  { user: ME, amount: 30, settled: paid.includes('me'), settledAt: paid.includes('me') ? new Date(1000) : null },
  { user: BEA, amount: 30, settled: paid.includes('bea'), settledAt: paid.includes('bea') ? new Date(2000) : null },
];

test('the payer reopens every paid share and the others are told', async (t) => {
  const expense = expenseDoc(shares('me', 'bea'));
  asMember(t, expense);
  t.mock.method(Payment, 'find', () => query([]));
  t.mock.method(User, 'findById', () => query({ _id: ALI, name: 'Ali' }));
  const told = t.mock.method(notificationService, 'notifyUser', async () => {});

  const result = await expenseService.reopenExpense(id(70), ALI);

  assert.deepEqual(
    result.splits.map((s) => [s.settled, s.settledAt]),
    [[false, null], [false, null], [false, null]]
  );
  assert.deepEqual(told.mock.calls.map((c) => String(c.arguments[0].userId)).sort(), [String(ME), String(BEA)].sort());
  assert.equal(told.mock.calls[0].arguments[0].title, 'Expense Reopened');
});

test('a member reopens only their own share, and is not told about it', async (t) => {
  const expense = expenseDoc(shares('me', 'bea'));
  asMember(t, expense);
  t.mock.method(Payment, 'find', () => query([]));
  const told = t.mock.method(notificationService, 'notifyUser', async () => {});

  const result = await expenseService.reopenExpense(id(70), ME);

  assert.deepEqual(result.splits.map((s) => s.settled), [false, false, true]);
  assert.equal(told.mock.callCount(), 0);
});

test('nothing paid: nothing to reopen', async (t) => {
  asMember(t, expenseDoc(shares()));
  await assert.rejects(expenseService.reopenExpense(id(70), ALI), (err) => err.statusCode === 409);
  await assert.rejects(expenseService.reopenExpense(id(70), ME), (err) => err.statusCode === 409);
});

test('a share squared by a Balances payment stays paid', async (t) => {
  const expense = expenseDoc(shares('me', 'bea'));
  asMember(t, expense);
  // Bea's share was closed by reconcile, with the same time as the payment.
  t.mock.method(Payment, 'find', () => query([{ closedAt: new Date(2000) }]));
  t.mock.method(User, 'findById', () => query({ _id: ALI, name: 'Ali' }));
  t.mock.method(notificationService, 'notifyUser', async () => {});

  const result = await expenseService.reopenExpense(id(70), ALI);
  assert.deepEqual(result.splits.map((s) => s.settled), [false, false, true]);
});

test('only payment-squared shares: refused, with why', async (t) => {
  asMember(t, expenseDoc(shares('bea')));
  t.mock.method(Payment, 'find', () => query([{ closedAt: new Date(2000) }]));
  await assert.rejects(expenseService.reopenExpense(id(70), ALI), (err) => err.statusCode === 409 && /payment/.test(err.message));
});

test('someone outside the group cannot reopen', async (t) => {
  asMember(t, expenseDoc(shares('me')));
  await assert.rejects(expenseService.reopenExpense(id(70), id(30)), (err) => err.statusCode === 403);
});

// ------------------------------------------------------------------- stays

test('stays are added to trips and events only', () => {
  for (const groupType of ['trip', 'event']) assert.doesNotThrow(() => assertStayGroup({ groupType }));
  for (const groupType of ['home', 'couple', 'other', 'work', 'family']) {
    assert.throws(
      () => assertStayGroup({ groupType }),
      (err) => err.statusCode === 400 && err.code === 'STAYS_TRIP_EVENT_ONLY',
      groupType
    );
  }
});
