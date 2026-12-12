require('../testkit/safeEnv');

/**
 * Currency per person (Rishi's brief, 12 Dec 2026):
 *   - PATCH /auth/me saves `currency` (INR, USD, EUR or GBP, anything else is
 *     400) and the user comes back with it; none saved yet comes back null.
 *   - Pushes and in-app notifications write amounts in each reader's own
 *     currency; budget pushes in the person's. Amounts are never converted.
 *   - Format: the symbol, then whole units, Indian grouping for rupees.
 *
 * Needs MongoDB on 127.0.0.1:27017 for the database parts (skipped otherwise).
 * Pushes are stand-ins: nothing is sent.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);
const app = require('../src/app');
const User = require('../src/models/User');
const Group = require('../src/models/Group');
const Notification = require('../src/models/Notification');
const pushService = require('../src/services/push.service');
const budgetService = require('../src/services/budget.service');
const { money, currencyOf, requestCurrency } = require('../src/utils/money');

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_currency';
let db = false;
let server;
let base;

test.before(async () => {
  try {
    await mongoose.connect(DB_URI, { serverSelectionTimeoutMS: 2000 });
    await mongoose.connection.dropDatabase();
    db = true;
  } catch (err) {
    console.log(`currency database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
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

const sign = (userId) => jwt.sign({ sub: String(userId) }, env.jwtSecret, { expiresIn: '1h' });
const call = async (method, url, { as, body } = {}) => {
  const res = await fetch(`${base}/api/v1${url}`, {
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

let counter = 0;
const person = (name, fields = {}) => {
  counter += 1;
  return User.create({
    name,
    email: `currency${counter}@example.test`,
    password: 'password123',
    emailVerified: true,
    username: `currency${counter}`,
    ...fields,
  });
};

// ---------------------------------------------------------------- the format

test('the symbol, then whole units: Indian grouping for rupees, the usual for the rest', () => {
  assert.equal(money(100000, 'INR'), '₹1,00,000');
  assert.equal(money(100000, 'USD'), '$100,000');
  assert.equal(money(2400, 'EUR'), '€2,400');
  assert.equal(money(5, 'GBP'), '£5');
  // No paise or cents, as in the app.
  assert.equal(money(2399.6, 'INR'), '₹2,400');
  assert.equal(money(-45, 'USD'), '-$45');
  // Nothing (or anything unknown) is rupees, as before.
  assert.equal(money(600), '₹600');
  assert.equal(money(600, 'JPY'), '₹600');
  assert.equal(currencyOf('usd'), 'USD');
  assert.equal(currencyOf('BTC'), null);
  // A request: its header first, then the person's own, then rupees.
  const req = (header, currency) => ({ get: () => header, user: { currency } });
  assert.equal(requestCurrency(req('GBP', 'USD')), 'GBP');
  assert.equal(requestCurrency(req(undefined, 'USD')), 'USD');
  assert.equal(requestCurrency(req('nope', undefined)), 'INR');
});

test('budget pushes are in the person\'s currency', () => {
  const message = budgetService.budgetMessage({ category: 'food', percent: 97, spent: 3900, limit: 4000, daysLeft: 27, currency: 'USD' });
  assert.match(message.body, /^You've used 97% \(\$3,900 of \$4,000\)\./);
  const rupees = budgetService.budgetMessage({ category: 'food', percent: 97, spent: 390000, limit: 400000, daysLeft: 27 });
  assert.match(rupees.body, /₹3,90,000 of ₹4,00,000/);
});

// ---------------------------------------------------------------- the user

withDb('PATCH /auth/me saves the currency; the user comes back with it', async () => {
  const maya = await person('Maya');
  const before = await call('GET', '/auth/me', { as: maya });
  assert.equal(before.status, 200);
  // None yet: null, so the app knows to send the phone's.
  assert.equal(before.data.user.currency, null);

  const set = await call('PATCH', '/auth/me', { as: maya, body: { currency: 'USD' } });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal(set.data.user.currency, 'USD');
  assert.equal((await call('GET', '/auth/me', { as: maya })).data.user.currency, 'USD');

  const euro = await call('PATCH', '/auth/me', { as: maya, body: { currency: 'EUR' } });
  assert.equal(euro.data.user.currency, 'EUR');
  assert.equal((await User.findById(maya._id).lean()).currency, 'EUR');

  for (const bad of ['JPY', 'usd', '', 7, null]) {
    const res = await call('PATCH', '/auth/me', { as: maya, body: { currency: bad } });
    assert.equal(res.status, 400, `${JSON.stringify(bad)} should be refused`);
  }
  assert.equal((await User.findById(maya._id).lean()).currency, 'EUR');
});

withDb('an expense push is written in each member\'s own currency', async (t) => {
  const pushes = [];
  t.mock.method(pushService, 'sendToUsers', (to, message) => pushes.push({ to: to.map(String), message }));
  const rajeev = await person('Rajeev', { currency: 'INR' });
  const sam = await person('Sam', { currency: 'EUR' });
  const old = await person('Old Account');
  const group = await Group.create({
    name: 'Office lunch',
    members: [rajeev._id, sam._id, old._id],
    createdBy: rajeev._id,
    admin: rajeev._id,
    admins: [rajeev._id],
  });

  const made = await call('POST', `/groups/${group._id}/expenses`, {
    as: rajeev,
    body: {
      description: 'Dinner',
      amount: 2400,
      paidBy: String(rajeev._id),
      splitType: 'equal',
      participants: [rajeev, sam, old].map((p) => String(p._id)),
    },
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));

  const bodyOf = async (who) =>
    (await Notification.findOne({ user: who._id, title: 'Expense Added' }).lean())?.body;
  assert.equal(await bodyOf(sam), 'An expense of €2,400 for Dinner was added by Rajeev.');
  // No currency saved yet: rupees, as before.
  assert.equal(await bodyOf(old), 'An expense of ₹2,400 for Dinner was added by Rajeev.');
  // The one who added it is not told.
  assert.equal(await bodyOf(rajeev), undefined);

  const added = pushes.filter((p) => p.message.title === 'Expense Added');
  const pushFor = (who) => added.find((p) => p.to.includes(String(who._id)))?.message.body;
  assert.equal(pushFor(sam), 'An expense of €2,400 for Dinner was added by Rajeev.');
  assert.equal(pushFor(old), 'An expense of ₹2,400 for Dinner was added by Rajeev.');
  // The amount itself is stored as it was typed, never converted.
  const row = await Notification.findOne({ user: sam._id, title: 'Expense Added' }).lean();
  assert.equal(row.amount, -2400);

  // A payment: the chat line in the recorder's currency, the note in the other person's.
  const paid = await call('POST', `/groups/${group._id}/payments`, {
    as: rajeev,
    body: { from: String(sam._id), to: String(rajeev._id), amount: 800 },
  });
  assert.equal(paid.status, 201, JSON.stringify(paid.body));
  const note = await Notification.findOne({ user: sam._id, title: 'Payment recorded' }).lean();
  assert.equal(note.body, 'Sam paid Rajeev €800 in "Office lunch".');
});
