require('../testkit/safeEnv');

/**
 * The "Just me" module (spec of 5 Dec 2026): personal expenses, My spending,
 * budgets that ring, monthly repeats, personal and repeating tasks, the new
 * reminder repeats and the Home cards.
 *
 * The rules that need no database run always. The rest run through the real
 * routes against a local MongoDB in a database of their own
 * (splix_test_justme, dropped at the end), and are skipped when none answers.
 * Pushes are caught, never sent.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);
const pushService = require('../src/services/push.service');

const pushes = [];
pushService.sendToUsers = async (userIds, content, options = {}) => {
  pushes.push({ userIds: userIds.map(String), content, silent: Boolean(options.silent) });
};
const visiblePushes = (type) => pushes.filter((p) => !p.silent && (!type || p.content.data?.type === type));

const app = require('../src/app');
const User = require('../src/models/User');
const Group = require('../src/models/Group');
const PersonalExpense = require('../src/models/PersonalExpense');
const Task = require('../src/models/Task');
const Reminder = require('../src/models/Reminder');
const Message = require('../src/models/Message');
const personalExpenseService = require('../src/services/personalExpense.service');
const budgetService = require('../src/services/budget.service');
const groupDeletion = require('../src/services/groupDeletion.service');
const { sweepOnce: sweepReminders } = require('../src/services/reminderSweep.service');
const rules = require('../src/utils/spendingRules');

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_justme';
const TZ = 'Asia/Kolkata';
let db = false;
let server;
let base;

// --- Rules (no database) -----------------------------------------------------

test('a month runs from local midnight on the 1st to the next 1st', () => {
  const { start, end, month } = rules.monthBounds('2026-12', TZ);
  assert.equal(month, '2026-12');
  assert.equal(start.toISOString(), '2026-11-30T18:30:00.000Z');
  assert.equal(end.toISOString(), '2026-12-31T18:30:00.000Z');
  assert.equal(rules.shiftMonth('2026-01', -1), '2025-12');
  assert.equal(rules.monthOf(new Date('2026-11-30T19:00:00Z'), TZ), '2026-12');
});

test('a monthly repeat on the 31st lands on the last day of a short month', () => {
  const next = rules.nextMonthlyRun(31, TZ, new Date('2027-02-01T00:00:00Z'));
  // 28 Feb 2027, 00:05 in India.
  assert.equal(next.toISOString(), '2027-02-27T18:35:00.000Z');
  const month = rules.addPeriod(new Date('2027-01-31T04:30:00Z'), 'monthly', TZ);
  assert.equal(month.toISOString(), '2027-02-28T04:30:00.000Z');
});

test('a repeating task ticked days late comes back after now, not in the past', () => {
  const now = new Date('2026-12-05T06:00:00Z');
  const next = rules.nextTurn(new Date('2026-12-01T04:30:00Z'), 'daily', TZ, now);
  assert.equal(next.toISOString(), '2026-12-06T04:30:00.000Z');
});

test('old group categories land where My spending shows them', () => {
  assert.equal(rules.spendingCategory('transport'), 'travel');
  assert.equal(rules.spendingCategory('housing'), 'utilities');
  assert.equal(rules.spendingCategory('rent'), 'utilities');
  assert.equal(rules.spendingCategory('entertainment'), 'fun');
  assert.equal(rules.spendingCategory(undefined), 'general');
  assert.equal(rules.spendingCategory('health'), 'health');
});

test('a budget rings once at the ring point and once at 100%, the higher when both are crossed', () => {
  assert.deepEqual(budgetService.levelToRing(85, [80, 100], []), { level: 80, mark: [80] });
  assert.equal(budgetService.levelToRing(90, [80, 100], [80]), null);
  assert.deepEqual(budgetService.levelToRing(105, [80, 100], [80]), { level: 100, mark: [100] });
  assert.deepEqual(budgetService.levelToRing(130, [80, 100], []), { level: 100, mark: [80, 100] });
  assert.equal(budgetService.levelToRing(79, [80, 100], []), null);
  const msg = budgetService.budgetMessage({ category: 'shopping', percent: 97, spent: 3900, limit: 4000, daysLeft: 27 });
  assert.equal(msg.title, 'Shopping budget');
  assert.equal(msg.body, "You've used 97% (₹3,900 of ₹4,000). 27 days left this month.");
});

test('the monthly summary is due on the 1st from 9:00, once', () => {
  const doc = { monthlySummary: true, tz: TZ, summarySentFor: null };
  assert.equal(budgetService.summaryDue(doc, new Date('2026-12-01T03:00:00Z')), null); // 08:30 there
  assert.equal(budgetService.summaryDue(doc, new Date('2026-12-01T04:00:00Z')), '2026-11');
  assert.equal(budgetService.summaryDue({ ...doc, summarySentFor: '2026-11' }, new Date('2026-12-01T04:00:00Z')), null);
  assert.equal(budgetService.summaryDue(doc, new Date('2026-12-05T04:00:00Z')), null);
});

// --- Through the API ---------------------------------------------------------

const sign = (userId) => jwt.sign({ sub: String(userId) }, env.jwtSecret, { expiresIn: '1h' });

const call = async (method, url, { as, body } = {}) => {
  const res = await fetch(base + url.replace(/^\/api\//, '/api/v1/'), {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(as ? { Authorization: `Bearer ${sign(as._id)}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json, data: json?.data };
};

let n = 0;
const makeUser = (name) => {
  n += 1;
  return User.create({ name, email: `justme${n}@example.test`, password: 'Passw0rd!x' });
};
const makeGroup = (name, members, groupType = 'home') => {
  n += 1;
  return Group.create({
    name,
    groupType,
    createdBy: members[0]._id,
    admin: members[0]._id,
    members: members.map((m) => m._id),
    inviteCode: `JUSTME${String(n).padStart(7, '0')}`,
  });
};

test.before(async () => {
  try {
    await mongoose.connect(DB_URI, { serverSelectionTimeoutMS: 2000 });
    await mongoose.connection.dropDatabase();
    await Promise.all(mongoose.modelNames().map((name) => mongoose.model(name).syncIndexes()));
    db = true;
  } catch (err) {
    console.log(`justMe database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
  }
  server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  server?.close();
  if (db) {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

const withDb = (name, run) =>
  test(name, async (t) => {
    if (!db) {
      t.skip('no MongoDB on 127.0.0.1:27017');
      return;
    }
    await run(t);
  });

const thisMonth = () => rules.monthOf(new Date(), TZ);

withDb('a new account with no group can add a personal expense, and nobody else can see it', async () => {
  const neha = await makeUser('Neha');
  const other = await makeUser('Other');

  const created = await call('POST', `/api/expenses?tz=${TZ}`, {
    as: neha,
    body: { amount: 450, description: 'Swiggy dinner', category: 'food', paidWith: 'upi' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const expense = created.data.expense;
  assert.equal(expense.kind, 'personal');
  assert.equal(expense.group, null);
  assert.equal(expense.amount, 450);

  // Yesterday, edited.
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const edited = await call('PATCH', `/api/expenses/${expense._id}`, {
    as: neha,
    body: { date: yesterday, amount: 500, note: 'with dessert' },
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.data.expense.amount, 500);

  // Someone else: as if it did not exist, whichever route.
  for (const [method, body] of [['GET'], ['PATCH', { amount: 1 }], ['DELETE']]) {
    // eslint-disable-next-line no-await-in-loop
    const res = await call(method, `/api/expenses/${expense._id}`, { as: other, body });
    assert.equal(res.status, 404, `${method} by someone else`);
  }
  const theirs = await call('GET', `/api/expenses/mine?month=${thisMonth()}&tz=${TZ}`, { as: other });
  assert.equal(theirs.data.expenses.length, 0);

  const mine = await call('GET', `/api/expenses/mine?tz=${TZ}`, { as: neha });
  assert.ok(mine.data.expenses.some((e) => e._id === expense._id) || rules.monthOf(yesterday, TZ) !== thisMonth());

  const removed = await call('DELETE', `/api/expenses/${expense._id}`, { as: neha });
  assert.equal(removed.status, 200);
  assert.equal(await PersonalExpense.countDocuments({ owner: neha._id }), 0);
});

withDb('My spending: personal in full, my share of a group bill whoever paid, settle-ups not counted', async () => {
  const me = await makeUser('Rishi');
  const aman = await makeUser('Aman');
  const meera = await makeUser('Meera');
  const priya = await makeUser('Priya');
  const flat = await makeGroup('Flat 302', [me, aman, meera, priya]);

  const bill = await call('POST', `/api/groups/${flat._id}/expenses`, {
    as: aman,
    body: {
      description: 'Groceries · DMart',
      amount: 2400,
      paidBy: String(aman._id),
      participants: [me, aman, meera, priya].map((u) => String(u._id)),
      category: 'food',
    },
  });
  assert.equal(bill.status, 201, JSON.stringify(bill.body));
  await call('POST', `/api/expenses?tz=${TZ}`, { as: me, body: { amount: 450, description: 'Swiggy dinner', category: 'food' } });
  // "Rishi paid Aman back": a settle-up, not spending.
  const paid = await call('POST', `/api/groups/${flat._id}/payments`, { as: me, body: { to: String(aman._id), amount: 600 } });
  assert.equal(paid.status, 201, JSON.stringify(paid.body));

  const spending = await call('GET', `/api/spending?tz=${TZ}`, { as: me });
  assert.equal(spending.status, 200);
  assert.equal(spending.data.total, 1050);
  assert.equal(spending.data.personal, 450);
  assert.equal(spending.data.groupShare, 600);
  const food = spending.data.byCategory.find((c) => c.category === 'food');
  assert.equal(food.total, 1050);
  assert.deepEqual(food.topGroups.map((g) => [g.name, g.amount]), [['Flat 302', 600]]);

  const items = await call('GET', `/api/spending/items?tz=${TZ}&category=food`, { as: me });
  const share = items.data.items.find((i) => i.kind === 'group');
  assert.equal(share.amount, 600);
  assert.equal(share.fullAmount, 2400);
  assert.equal(share.paidBy.name, 'Aman');
  assert.equal(share.group.name, 'Flat 302');
  const onlyMine = await call('GET', `/api/spending/items?tz=${TZ}&kind=personal`, { as: me });
  assert.ok(onlyMine.data.items.every((i) => i.kind === 'personal'));

  // Screen 6.
  const detail = await call('GET', `/api/expenses/${bill.data.expense._id}`, { as: me });
  assert.equal(detail.data.expense.myShare, 600);
  assert.equal(detail.data.expense.myCategory, 'food');

  // Change the category just for me: my spending moves, the group expense and Aman's do not.
  const moved = await call('PUT', '/api/spending/category-override', {
    as: me,
    body: { expenseId: bill.data.expense._id, category: 'utilities' },
  });
  assert.equal(moved.status, 200);
  const after = await call('GET', `/api/spending?tz=${TZ}`, { as: me });
  assert.equal(after.data.byCategory.find((c) => c.category === 'utilities').total, 600);
  const amans = await call('GET', `/api/spending?tz=${TZ}`, { as: aman });
  assert.equal(amans.data.byCategory.find((c) => c.category === 'food').total, 600);
  const groupView = await call('GET', `/api/expenses/${bill.data.expense._id}`, { as: aman });
  assert.equal(groupView.data.expense.category, 'food');

  // Someone with no share cannot move it.
  const stranger = await makeUser('Stranger');
  const refused = await call('PUT', '/api/spending/category-override', {
    as: stranger,
    body: { expenseId: bill.data.expense._id, category: 'fun' },
  });
  assert.equal(refused.status, 404);

  // The group is deleted: the share still counts, under its last name.
  await groupDeletion.deleteGroup(flat._id, me._id);
  const kept = await call('GET', `/api/spending/items?tz=${TZ}&kind=group`, { as: me });
  assert.equal(kept.data.items.length, 1);
  assert.equal(kept.data.items[0].amount, 600);
  assert.equal(kept.data.items[0].group.name, 'Flat 302');
  assert.equal(kept.data.items[0].category, 'utilities');

  const trends = await call('GET', `/api/spending/trends?months=6&tz=${TZ}`, { as: me });
  assert.equal(trends.data.months.length, 6);
  assert.equal(trends.data.months.at(-1).total, 1050);
});

withDb('a budget rings at the ring point, again over the limit, then not again that month', async () => {
  const me = await makeUser('Budgeter');
  const put = await call('PUT', `/api/budgets?tz=${TZ}`, {
    as: me,
    body: { budgets: [{ category: 'food', limit: 1000 }], ringAt: 80, monthlySummary: true },
  });
  assert.equal(put.status, 200);
  assert.deepEqual(put.data, { budgets: [{ category: 'food', limit: 1000 }], ringAt: 80, monthlySummary: true });

  const before = visiblePushes('budget').length;
  const add = (amount) =>
    call('POST', `/api/expenses?tz=${TZ}`, { as: me, body: { amount, description: 'Zomato', category: 'food' } });
  await add(850);
  assert.equal(visiblePushes('budget').length, before + 1);
  assert.equal(visiblePushes('budget').at(-1).content.data.percent, 85);
  await add(100);
  assert.equal(visiblePushes('budget').length, before + 1);
  await add(200);
  assert.equal(visiblePushes('budget').length, before + 2);
  assert.equal(visiblePushes('budget').at(-1).content.data.percent, 115);
  await add(300);
  assert.equal(visiblePushes('budget').length, before + 2);

  const summary = await call('GET', `/api/spending?tz=${TZ}`, { as: me });
  assert.equal(summary.data.byCategory[0].budget, 1000);
});

withDb('repeat every month: a copy on the day, and stopping it from a copy stops the series', async () => {
  const me = await makeUser('Renter');
  const created = await call('POST', `/api/expenses?tz=${TZ}`, {
    as: me,
    body: { amount: 15000, description: 'Rent', category: 'utilities', repeat: { every: 'month', dayOfMonth: 5 } },
  });
  assert.equal(created.status, 201);
  assert.deepEqual(created.data.expense.repeat, { every: 'month', dayOfMonth: 5 });
  const original = await PersonalExpense.findById(created.data.expense._id);
  assert.ok(original.repeat.nextAt > new Date());

  const repeating = await call('GET', '/api/expenses/repeating', { as: me });
  assert.equal(repeating.data.expenses.length, 1);

  const copy = await personalExpenseService.runRepeat(original.toObject(), original.repeat.nextAt);
  assert.equal(String(copy.repeatOf), String(original._id));
  assert.equal(copy.amount, 15000);
  // The same turn twice makes one copy.
  assert.equal(await personalExpenseService.runRepeat(original.toObject(), original.repeat.nextAt), null);

  const stopped = await call('PATCH', `/api/expenses/${copy._id}`, { as: me, body: { repeat: null } });
  assert.equal(stopped.status, 200);
  const again = await PersonalExpense.findById(original._id);
  assert.equal(again.repeat, null);
  assert.equal(await PersonalExpense.countDocuments({ owner: me._id }), 2);

  const trends = await call('GET', `/api/spending/trends?tz=${TZ}`, { as: me });
  assert.equal(trends.data.repeatingMonthly, 0);
});

withDb('personal tasks: private, in My Day with group tasks, and a reminder that goes with them', async () => {
  const me = await makeUser('Tasker');
  const aman = await makeUser('Aman T');
  const flat = await makeGroup('Flat T', [me, aman]);
  const soon = new Date(Date.now() + 2 * 60 * 60 * 1000);
  const endOfToday = rules.monthBounds(null, TZ); // just to keep TZ in use
  assert.ok(endOfToday.start);

  const created = await call('POST', '/api/tasks', {
    as: me,
    body: { title: 'Pay credit card bill', dueAt: soon.toISOString(), priority: 'high', amount: 12400 },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const task = created.data.task;
  assert.equal(task.group, null);
  assert.equal(String(task.owner), String(me._id));

  const groupTask = await call('POST', `/api/groups/${flat._id}/tasks`, {
    as: me,
    body: { title: 'Buy milk and eggs', dueAt: soon.toISOString() },
  });
  assert.equal(groupTask.status, 201);

  // Nobody else sees it: not by id, not in their My Day, not in the group chat.
  for (const method of ['GET', 'DELETE']) {
    // eslint-disable-next-line no-await-in-loop
    const res = await call(method, `/api/tasks/${task._id}`, { as: aman });
    assert.equal(res.status, 404);
  }
  const patched = await call('PATCH', `/api/tasks/${task._id}`, { as: aman, body: { title: 'x' } });
  assert.equal(patched.status, 404);
  const theirDay = await call('GET', `/api/tasks/my-day?tz=${TZ}`, { as: aman });
  assert.ok(!theirDay.data.tasks.some((t) => t._id === task._id));
  assert.equal(await Message.countDocuments({ task: task._id }), 0);

  const myDay = await call('GET', `/api/tasks/my-day?tz=${TZ}`, { as: me });
  const ids = myDay.data.tasks.map((t) => t._id);
  assert.ok(ids.includes(task._id));
  assert.ok(ids.includes(groupTask.data.task._id));
  assert.equal(myDay.data.tasks.find((t) => t._id === task._id).group, null);

  const mine = await call('GET', '/api/tasks/mine?status=open', { as: me });
  assert.deepEqual(mine.data.tasks.map((t) => t._id), [task._id]);

  // A reminder on it (personal), refused on someone else's task.
  const remindAt = new Date(soon.getTime() - 30 * 60 * 1000).toISOString();
  const reminder = await call('POST', '/api/reminders', { as: me, body: { title: 'Pay credit card bill', remindAt, task: task._id } });
  assert.equal(reminder.status, 201, JSON.stringify(reminder.body));
  const linked = await Task.findById(task._id);
  assert.equal(linked.alert.kind, 'reminder');
  const notYours = await call('POST', '/api/reminders', { as: aman, body: { title: 'x', remindAt, task: task._id } });
  assert.equal(notYours.status, 400);
  const peek = await call('PATCH', `/api/reminders/${reminder.data.reminder._id}`, { as: aman, body: { title: 'x' } });
  assert.equal(peek.status, 404);

  // Done: its reminder stops. Deleted: its reminder goes.
  await call('PATCH', `/api/tasks/${task._id}`, { as: me, body: { status: 'done' } });
  assert.equal((await Reminder.findById(reminder.data.reminder._id)).enabled, false);
  const gone = await call('DELETE', `/api/tasks/${task._id}`, { as: me });
  assert.equal(gone.status, 200);
  assert.equal(await Reminder.countDocuments({ task: task._id }), 0);
});

withDb('a repeating task comes back when done, with its reminder, and only once', async () => {
  const me = await makeUser('Repeater');
  const dueAt = new Date(Date.now() + 60 * 60 * 1000);
  const created = await call('POST', '/api/tasks', {
    as: me,
    body: { title: 'Take vitamins', dueAt: dueAt.toISOString(), repeat: 'daily', subtasks: [{ title: 'Water', done: true }] },
  });
  const task = created.data.task;
  assert.equal(task.repeat, 'daily');
  const reminder = await call('POST', `/api/reminders?tz=${TZ}`, {
    as: me,
    body: { title: 'Take vitamins', remindAt: new Date(dueAt.getTime() - 10 * 60 * 1000).toISOString(), task: task._id },
  });
  assert.equal(reminder.status, 201);

  const done = await call('PATCH', `/api/tasks/${task._id}?tz=${TZ}`, { as: me, body: { status: 'done' } });
  assert.equal(done.status, 200);
  const next = done.data.next;
  assert.ok(next, 'the next one comes back in the response');
  assert.equal(next.status, 'open');
  assert.equal(next.repeat, 'daily');
  assert.equal(String(next.repeatOf), task._id);
  assert.equal(new Date(next.dueAt).getTime(), dueAt.getTime() + 24 * 60 * 60 * 1000);
  assert.equal(next.subtasks[0].done, false);
  assert.equal(next.alert.kind, 'reminder');
  const nextReminder = await Reminder.findById(next.alert.reminderId);
  assert.equal(new Date(nextReminder.remindAt).getTime(), dueAt.getTime() + 24 * 60 * 60 * 1000 - 10 * 60 * 1000);

  // Untick and tick again: no second copy.
  await call('PATCH', `/api/tasks/${task._id}`, { as: me, body: { status: 'open' } });
  const again = await call('PATCH', `/api/tasks/${task._id}`, { as: me, body: { status: 'done' } });
  assert.equal(again.data.next, undefined);
  assert.equal(await Task.countDocuments({ owner: me._id }), 2);
});

withDb('reminders repeat daily, weekly or monthly, and older apps keep their weekly switch', async () => {
  const me = await makeUser('Reminded');
  const at = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const daily = await call('POST', `/api/reminders?tz=${TZ}`, { as: me, body: { title: 'Vitamins', remindAt: at, repeat: 'daily' } });
  assert.equal(daily.status, 201);
  assert.equal(daily.data.reminder.repeat, 'daily');
  assert.equal(daily.data.reminder.repeatWeekly, false);

  // An old app turning "weekly" off leaves a daily one daily.
  const old = await call('PATCH', `/api/reminders/${daily.data.reminder._id}`, { as: me, body: { repeatWeekly: false } });
  assert.equal(old.data.reminder.repeat, 'daily');
  const weekly = await call('POST', '/api/reminders', { as: me, body: { title: 'Gym', remindAt: at, repeatWeekly: true } });
  assert.equal(weekly.data.reminder.repeat, 'weekly');
  assert.equal(weekly.data.reminder.repeatWeekly, true);
  const monthly = await call('PATCH', `/api/reminders/${weekly.data.reminder._id}`, { as: me, body: { repeat: 'monthly' } });
  assert.equal(monthly.data.reminder.repeat, 'monthly');
  assert.equal(monthly.data.reminder.repeatWeekly, false);

  // The sweep moves a daily one on a day and tells the phones.
  const stored = await Reminder.findById(daily.data.reminder._id);
  const due = new Date(stored.remindAt.getTime() + 1000);
  await sweepReminders(due);
  const moved = await Reminder.findById(stored._id);
  assert.equal(moved.remindAt.getTime(), stored.remindAt.getTime() + 24 * 60 * 60 * 1000);
  assert.equal(moved.firedAt, null);
  assert.ok(pushes.some((p) => p.silent && p.content.data.action === 'upsert' && p.content.data.reminder._id === String(stored._id)));

  const list = await call('GET', '/api/reminders', { as: me });
  assert.ok(list.data.reminders.every((r) => r.group === null && r.createdBy?.name === 'Reminded'));
});

withDb('Home: a full Home with no group, with the spending, today and next reminder cards', async () => {
  const me = await makeUser('Neha H');
  await call('POST', `/api/expenses?tz=${TZ}`, { as: me, body: { amount: 12850, description: 'Laptop bag', category: 'shopping' } });
  await call('PUT', `/api/budgets?tz=${TZ}`, { as: me, body: { budgets: [{ category: 'shopping', limit: 20000 }] } });
  await call('POST', '/api/tasks', { as: me, body: { title: 'Gym', dueAt: new Date(Date.now() + 60 * 1000).toISOString() } });
  await call('POST', '/api/reminders', {
    as: me,
    body: { title: 'Take vitamins', remindAt: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString() },
  });

  const home = await call('GET', `/api/home?tz=${TZ}`, { as: me });
  assert.equal(home.status, 200);
  assert.equal(home.data.groupCount, 0);
  assert.equal(home.data.spending.total, 12850);
  assert.deepEqual(home.data.spending.nearestBudget, { category: 'shopping', percent: 64 });
  assert.equal(home.data.today.count >= 0, true);
  assert.equal(home.data.nextReminder.title, 'Take vitamins');
  assert.equal(home.data.nextReminder.group, null);
});
