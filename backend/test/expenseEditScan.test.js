require('../testkit/safeEnv');

/**
 * Rishi's 9 Dec asks:
 *  - POST /expenses/receipt/scan: a bill photo read by OpenAI into { amount,
 *    title, date, category }, each null when unread; the photo is not kept.
 *  - PATCH /expenses/:id for group expenses, with the body that made them;
 *    only the person who added it or who paid may; balances follow.
 *  - createdBy on each expense of GET /groups/:id/expenses.
 *
 * OpenAI is a fake that hands back scripted answers: these tests check what
 * the server does around it, not how well the model reads bills. The database
 * tests use a local MongoDB in their own database and are skipped without one.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const sharp = require('sharp');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);

const scanner = require('../src/services/receiptScan.service');
const storage = require('../src/storage');
const AiError = require('../src/utils/AiError');
const app = require('../src/app');
const User = require('../src/models/User');
const Group = require('../src/models/Group');
const Expense = require('../src/models/Expense');
const Message = require('../src/models/Message');
const Notification = require('../src/models/Notification');
const PersonalExpense = require('../src/models/PersonalExpense');
const ReceiptScanLog = require('../src/models/ReceiptScanLog');
const WalletSettings = require('../src/models/WalletSettings');
const Wallet = require('../src/models/Wallet');
const walletService = require('../src/services/wallet.service');

// --- Fakes ---------------------------------------------------------------------

const scanCalls = [];
let reply = () => ({ amount: 1180, currency: 'INR', title: 'Cafe Coffee Day', date: '2026-12-08', category: 'food' });
scanner.outside.respond = async (body) => {
  scanCalls.push(body);
  return { data: reply(body), usage: { inputTokens: 1500, cachedTokens: 0, outputTokens: 120 }, aiModel: body.model, billed: true };
};

const originalKey = env.openai.apiKey;
const withKey = () => {
  env.openai.apiKey = 'sk-test-0123456789abcdef';
  env.openai.receiptScansPerDay = 30;
};
test.after(() => {
  env.openai.apiKey = originalKey;
});

// --- Rules (no database) -------------------------------------------------------

test('what is read is checked: rupees only, a real past date, a known category, a short title', () => {
  const now = new Date('2026-12-09T10:00:00Z');
  assert.deepEqual(
    scanner.shape({ amount: 1180.456, currency: 'INR', title: '  Cafe   Coffee Day ', date: '2026-12-08', category: 'food' }, now),
    { amount: 1180.46, title: 'Cafe Coffee Day', date: '2026-12-08', category: 'food', amountSource: 'total' }
  );
  // No currency shown: taken as rupees. Another currency: no amount.
  assert.equal(scanner.shape({ amount: 250, currency: null }, now).amount, 250);
  assert.equal(scanner.shape({ amount: 12.5, currency: 'USD' }, now).amount, null);
  // Someone whose amounts are in dollars: a dollar bill is read, a rupee one is not.
  assert.equal(scanner.shape({ amount: 12.5, currency: 'USD' }, now, 'USD').amount, 12.5);
  assert.equal(scanner.shape({ amount: 250, currency: 'INR' }, now, 'USD').amount, null);
  assert.equal(scanner.shape({ amount: 250, currency: null }, now, 'USD').amount, 250);
  assert.equal(scanner.shape({ amount: 0, currency: 'INR' }, now).amount, null);
  assert.equal(scanner.shape({ amount: 20_000_000, currency: 'INR' }, now).amount, null);
  // Dates: no 31 Feb, nothing from the future, nothing before 2000.
  assert.equal(scanner.dateOf('2026-02-31', now), null);
  assert.equal(scanner.dateOf('2026-12-25', now), null);
  assert.equal(scanner.dateOf('1999-12-31', now), null);
  assert.equal(scanner.dateOf('08/12/2026', now), null);
  assert.equal(scanner.dateOf('2026-12-10', now), '2026-12-10');
  assert.equal(scanner.shape({ category: 'rent' }, now).category, null);
  assert.equal(scanner.shape({ title: 'x'.repeat(100) }, now).title.length, 60);
  assert.deepEqual(scanner.shape(null, now), { amount: null, title: null, date: null, category: null, amountSource: null });
});

test('no grand total in the photo: the amount is added up from the bill', () => {
  const now = new Date('2026-12-09T10:00:00Z');
  const read = (fields) => scanner.shape({ amount: null, subtotal: null, items: [], charges: [], discounts: [], currency: 'INR', ...fields }, now);
  // Subtotal + CGST + SGST + round-off.
  let out = read({ subtotal: 1000, items: [400, 600], charges: [25, 25, -0.4] });
  assert.equal(out.amount, 1049.6);
  assert.equal(out.amountSource, 'added');
  // No subtotal: the item lines, plus tax, minus a discount (sent as a positive number).
  out = read({ items: [100, 250.5], charges: [17.53], discounts: [50] });
  assert.equal(out.amount, 318.03);
  assert.equal(typeof out.amount, 'number');
  // A discount sent with a minus sign is still taken off once.
  assert.equal(read({ subtotal: 500, discounts: [-100] }).amount, 400);
  // A printed total always wins over the sum.
  out = scanner.shape({ amount: 1180, subtotal: 1000, items: [1000], charges: [100], discounts: [], currency: 'INR' }, now);
  assert.equal(out.amount, 1180);
  assert.equal(out.amountSource, 'total');
  // Only taxes, nothing to add them to: no amount.
  assert.equal(read({ charges: [18] }).amount, null);
  assert.equal(read({ charges: [18] }).amountSource, null);
  // Another currency, added up or not: no amount.
  assert.equal(read({ subtotal: 500, currency: 'USD' }).amount, null);
  // A total that was read but refused (0) is not replaced by a sum.
  assert.equal(scanner.shape({ amount: 0, subtotal: 500, items: [], charges: [], discounts: [], currency: 'INR' }, now).amount, null);
  // Discounts larger than the bill: nothing sensible to fill in.
  assert.equal(read({ subtotal: 100, discounts: [150] }).amount, null);
});

test('the OpenAI request: the photo inline, strict JSON, nothing stored, no user id sent', () => {
  const body = scanner.requestFor(Buffer.from('jpeg'), 'gpt-6.1-terra', '65a000000000000000000010');
  assert.equal(body.model, 'gpt-6.1-terra');
  assert.equal(body.store, false);
  assert.equal(body.text.format.strict, true);
  const image = body.input[0].content.find((part) => part.type === 'input_image');
  assert.equal(image.image_url, `data:image/jpeg;base64,${Buffer.from('jpeg').toString('base64')}`);
  assert.match(body.safety_identifier, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(body).includes('65a000000000000000000010'), false);
  const schema = body.text.format.schema;
  assert.deepEqual([...schema.required].sort(), Object.keys(schema.properties).sort());
  assert.deepEqual(schema.properties.category.enum.slice(0, -1), scanner.CATEGORIES);
});

// --- Through the API -------------------------------------------------------------

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_expense_edit';
let db = false;
let server;
let base;

test.before(async () => {
  try {
    await mongoose.connect(DB_URI, { serverSelectionTimeoutMS: 2000 });
    await mongoose.connection.dropDatabase();
    db = true;
  } catch (err) {
    console.log(`expense edit/scan database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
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
    withKey();
    scanCalls.length = 0;
    await run(t);
  });

const sign = (userId) => jwt.sign({ sub: String(userId) }, env.jwtSecret, { expiresIn: '1h' });

const call = async (method, url, { as, body, form } = {}) => {
  const res = await fetch(`${base}/api/v1${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(as ? { Authorization: `Bearer ${sign(as._id)}` } : {}),
    },
    body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json, data: json?.data };
};

let counter = 0;
const person = (name) => {
  counter += 1;
  return User.create({ name, email: `edit${counter}@example.com`, password: 'password123', emailVerified: true });
};

const flat = async () => {
  const rishi = await person('Rishi');
  const aman = await person('Aman');
  const meera = await person('Meera');
  const group = await Group.create({
    name: `Flat ${counter}`,
    groupType: 'home',
    members: [rishi._id, aman._id, meera._id],
    createdBy: rishi._id,
    admin: rishi._id,
  });
  return { rishi, aman, meera, group };
};

const billPhoto = () =>
  sharp({ create: { width: 60, height: 120, channels: 3, background: '#ffffff' } }).jpeg().toBuffer();

const scanForm = async (bytes, type = 'image/jpeg') => {
  const form = new FormData();
  form.append('photo', new Blob([bytes ?? (await billPhoto())], { type }), 'bill.jpg');
  return form;
};

withDb('bill scan: the photo is read, nothing is stored, the cost is logged', async (t) => {
  const { rishi } = await flat();
  const upload = t.mock.method(storage, 'upload', async () => {
    throw new Error('a scanned bill must not be stored');
  });
  const res = await call('POST', '/expenses/receipt/scan', { as: rishi, form: await scanForm() });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.data, { amount: 1180, title: 'Cafe Coffee Day', date: '2026-12-08', category: 'food', amountSource: 'total' });
  assert.equal(typeof res.data.amount, 'number');
  assert.equal(upload.mock.callCount(), 0);
  assert.equal(scanCalls.length, 1);
  assert.equal(scanCalls[0].model, 'gpt-6.1-terra');
  assert.match(scanCalls[0].input[0].content[1].image_url, /^data:image\/jpeg;base64,/);

  const log = await ReceiptScanLog.findOne({ user: rishi._id }).lean();
  assert.equal(log.ok, true);
  assert.ok(log.usd > 0);
  assert.equal(log.inputTokens, 1500);
  assert.equal(Object.keys(log).some((key) => /photo|image|amount|title/i.test(key)), false);
});

withDb('bill scan: a foreign bill has no amount; an unreadable one is all null; refusals too', async () => {
  const { rishi } = await flat();
  reply = () => ({ amount: 42.5, currency: 'EUR', title: 'Cafe de Flore', date: '2026-12-01', category: 'food' });
  const foreign = await call('POST', '/expenses/receipt/scan', { as: rishi, form: await scanForm() });
  assert.equal(foreign.status, 200);
  assert.deepEqual(foreign.data, { amount: null, title: 'Cafe de Flore', date: '2026-12-01', category: 'food', amountSource: null });

  reply = () => ({ amount: null, currency: null, title: null, date: null, category: null });
  const blank = await call('POST', '/expenses/receipt/scan', { as: rishi, form: await scanForm() });
  assert.equal(blank.status, 200);
  assert.deepEqual(blank.data, { amount: null, title: null, date: null, category: null, amountSource: null });

  reply = () => {
    throw new AiError('REFUSED');
  };
  const refused = await call('POST', '/expenses/receipt/scan', { as: rishi, form: await scanForm() });
  assert.equal(refused.status, 200);
  assert.deepEqual(refused.data, { amount: null, title: null, date: null, category: null, amountSource: null });

  reply = () => {
    throw new AiError('SERVER', { retryable: true });
  };
  const down = await call('POST', '/expenses/receipt/scan', { as: rishi, form: await scanForm() });
  assert.equal(down.status, 503);
  assert.equal(down.body.code, 'SCAN_UNAVAILABLE');
  reply = () => ({ amount: 1180, currency: 'INR', title: 'Cafe Coffee Day', date: '2026-12-08', category: 'food' });
});

withDb('bill scan: total cut off, so the amount is added up and the scan is charged', async () => {
  const { rishi } = await flat();
  reply = () => ({
    amount: null,
    subtotal: null,
    items: [220, 180, 90],
    charges: [12.25, 12.25, 0.5],
    discounts: [],
    currency: 'INR',
    title: 'Hotel Saravana Bhavan',
    date: '2026-12-08',
    category: 'food',
  });
  const res = await call('POST', '/expenses/receipt/scan', { as: rishi, form: await scanForm() });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.data, {
    amount: 515,
    title: 'Hotel Saravana Bhavan',
    date: '2026-12-08',
    category: 'food',
    amountSource: 'added',
  });
  const log = await ReceiptScanLog.findOne({ user: rishi._id }).sort({ createdAt: -1 }).lean();
  assert.equal(log.ok, true);
  reply = () => ({ amount: 1180, currency: 'INR', title: 'Cafe Coffee Day', date: '2026-12-08', category: 'food' });
});

withDb('bill scan: no photo, not a photo, not set up, and the daily limit', async () => {
  const { rishi } = await flat();
  assert.equal((await call('POST', '/expenses/receipt/scan', { as: rishi, form: new FormData() })).status, 400);
  const notImage = await call('POST', '/expenses/receipt/scan', { as: rishi, form: await scanForm(Buffer.from('not a picture')) });
  assert.equal(notImage.status, 400);
  assert.equal(scanCalls.length, 0);
  assert.equal((await call('POST', '/expenses/receipt/scan', { form: await scanForm() })).status, 401);

  env.openai.receiptScansPerDay = 2;
  for (let i = 0; i < 2; i += 1) {
    assert.equal((await call('POST', '/expenses/receipt/scan', { as: rishi, form: await scanForm() })).status, 200);
  }
  const third = await call('POST', '/expenses/receipt/scan', { as: rishi, form: await scanForm() });
  assert.equal(third.status, 429);
  assert.equal(third.body.code, 'SCAN_LIMIT');
  assert.equal(third.body.limit, 2);
  assert.equal(scanCalls.length, 2);

  env.openai.apiKey = '';
  const off = await call('POST', '/expenses/receipt/scan', { as: rishi, form: await scanForm() });
  assert.equal(off.status, 503);
  assert.equal(off.body.code, 'SCAN_UNAVAILABLE');
});

withDb('bill scan: paid from credits, given back when nothing is read or it fails, 402 NO_CREDITS before OpenAI', async () => {
  const { rishi } = await flat();
  await WalletSettings.updateOne({ key: 'wallet' }, { $set: { 'prices.billScan': 3 } }, { upsert: true });
  try {
    const start = await walletService.balanceOf(rishi._id);
    assert.equal((await call('POST', '/expenses/receipt/scan', { as: rishi, form: await scanForm() })).status, 200);
    assert.equal(await walletService.balanceOf(rishi._id), start - 3);

    reply = () => ({ amount: null, currency: null, title: null, date: null, category: null });
    assert.equal((await call('POST', '/expenses/receipt/scan', { as: rishi, form: await scanForm() })).status, 200);
    reply = () => {
      throw new AiError('SERVER', { retryable: true });
    };
    assert.equal((await call('POST', '/expenses/receipt/scan', { as: rishi, form: await scanForm() })).status, 503);
    assert.equal(await walletService.balanceOf(rishi._id), start - 3);
    reply = () => ({ amount: 1180, currency: 'INR', title: 'Cafe Coffee Day', date: '2026-12-08', category: 'food' });

    const wallet = await call('GET', '/wallet', { as: rishi });
    assert.equal(wallet.data.wallet.prices.billScan, 3);
    assert.ok('tellDaizo' in wallet.data.wallet.prices && 'faceScan' in wallet.data.wallet.prices);

    await WalletSettings.updateOne({ key: 'wallet' }, { $set: { 'prices.billScan': 100000 } });
    const before = scanCalls.length;
    const broke = await call('POST', '/expenses/receipt/scan', { as: rishi, form: await scanForm() });
    assert.equal(broke.status, 402);
    assert.equal(broke.body.code, 'NO_CREDITS');
    assert.equal(broke.body.needed, 100000);
    assert.equal(broke.body.balance, start - 3);
    assert.equal(broke.body.feature, 'bill_scan');
    assert.equal(scanCalls.length, before);
  } finally {
    await WalletSettings.deleteMany({});
  }
});

withDb('raising the monthly free credits during the month adds the difference now, once', async () => {
  await WalletSettings.updateOne(
    { key: 'wallet' },
    { $set: { monthlyFree: 20, signupBonus: 0, 'prices.billScan': 3 } },
    { upsert: true }
  );
  try {
    const { rishi } = await flat();
    assert.equal(await walletService.balanceOf(rishi._id), 20);
    await walletService.charge(rishi._id, { feature: 'bill_scan', key: `test-scan:${rishi._id}` });
    assert.equal(await walletService.balanceOf(rishi._id), 17);

    await WalletSettings.updateOne({ key: 'wallet' }, { $set: { monthlyFree: 100 } });
    assert.equal(await walletService.balanceOf(rishi._id), 97);
    assert.equal(await walletService.balanceOf(rishi._id), 97);

    // Lowering it takes nothing back this month.
    await WalletSettings.updateOne({ key: 'wallet' }, { $set: { monthlyFree: 50 } });
    assert.equal(await walletService.balanceOf(rishi._id), 97);

    // A wallet from before the amount was kept counts what it holds as given.
    await Wallet.updateOne({ user: rishi._id }, { $set: { freeGranted: null } });
    await WalletSettings.updateOne({ key: 'wallet' }, { $set: { monthlyFree: 120 } });
    assert.equal(await walletService.balanceOf(rishi._id), 120);
    const wallet = await call('GET', '/wallet', { as: rishi });
    assert.equal(wallet.data.wallet.monthlyFree, 120);
  } finally {
    await WalletSettings.deleteMany({});
  }
});

withDb('the admin panel saves the bill scan and Face Scan prices; an older panel leaves them as they are', async () => {
  const { rishi } = await flat();
  const body = (prices) => ({ prices, callBlockMinutes: 10, signupBonus: 50, monthlyFree: 100, coAdminGrantCap: 500 });
  try {
    const saved = await walletService.updateSettings(body({ aiItinerary: 20, callBlock: 5, tellDaizo: 2, billScan: 4, faceScan: 6 }), rishi);
    assert.deepEqual(saved.prices, { aiItinerary: 20, callBlock: 5, tellDaizo: 2, billScan: 4, faceScan: 6 });
    const older = await walletService.updateSettings(body({ aiItinerary: 20, callBlock: 5 }), rishi);
    assert.equal(older.prices.billScan, 4);
    assert.equal(older.prices.faceScan, 6);
  } finally {
    await WalletSettings.deleteMany({});
  }
});

// --- Editing a group expense -----------------------------------------------------

const addExpense = (as, group, body) => call('POST', `/groups/${group._id}/expenses`, { as, body });

withDb('the creator edits a group expense: new numbers, new shares, its card and balances follow', async () => {
  const { rishi, aman, meera, group } = await flat();
  const made = await addExpense(rishi, group, {
    description: 'Dinner',
    amount: 900,
    paidBy: String(rishi._id),
    participants: [String(rishi._id), String(aman._id), String(meera._id)],
    category: 'food',
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.data.expense._id;
  assert.equal(await Notification.countDocuments({ user: meera._id, entityId: id }), 1);

  // Meera was not there after all, and it was 1200.
  const res = await call('PATCH', `/expenses/${id}`, {
    as: rishi,
    body: {
      description: 'Dinner at Toit',
      amount: 1200,
      paidBy: String(rishi._id),
      splitType: 'equal',
      participants: [String(rishi._id), String(aman._id)],
      category: 'fun',
    },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const { expense } = res.data;
  assert.equal(expense.description, 'Dinner at Toit');
  assert.equal(expense.amount, 1200);
  assert.equal(expense.category, 'fun');
  assert.deepEqual(expense.splits.map((s) => [s.user.name, s.amount]), [['Rishi', 600], ['Aman', 600]]);
  assert.equal(expense.paidBy.name, 'Rishi');

  // Same record, same author; its chat card says the new name.
  const saved = await Expense.findById(id).lean();
  assert.equal(String(saved.createdBy), String(rishi._id));
  const cards = await Message.find({ expense: id }).lean();
  assert.equal(cards.length, 1);
  assert.equal(cards[0].text, 'Dinner at Toit');
  // Meera owes nothing on it now: her "you owe" is gone, Aman's stays.
  assert.equal(await Notification.countDocuments({ user: meera._id, entityId: id }), 0);
  assert.equal(await Notification.countDocuments({ user: aman._id, entityId: id }), 1);

  // The list says who added each expense.
  const list = await call('GET', `/groups/${group._id}/expenses`, { as: aman });
  assert.equal(list.status, 200);
  assert.equal(String(list.data.expenses[0].createdBy), String(rishi._id));
});

withDb('only the person who added it or who paid can edit; the body is checked like a new expense', async () => {
  const { rishi, aman, meera, group } = await flat();
  // Rishi adds it, Aman paid.
  const made = await addExpense(rishi, group, {
    description: 'Cab',
    amount: 300,
    paidBy: String(aman._id),
    participants: [String(rishi._id), String(aman._id), String(meera._id)],
  });
  const id = made.data.expense._id;
  const body = {
    description: 'Cab to airport',
    amount: 360,
    paidBy: String(aman._id),
    splitType: 'exact',
    splits: [
      { user: String(rishi._id), amount: 120 },
      { user: String(aman._id), amount: 120 },
      { user: String(meera._id), amount: 120 },
    ],
  };
  const byMeera = await call('PATCH', `/expenses/${id}`, { as: meera, body });
  assert.equal(byMeera.status, 403);
  const byAman = await call('PATCH', `/expenses/${id}`, { as: aman, body });
  assert.equal(byAman.status, 200, JSON.stringify(byAman.body));
  assert.equal(byAman.data.expense.amount, 360);

  const stranger = await person('Stranger');
  assert.equal((await call('PATCH', `/expenses/${id}`, { as: stranger, body })).status, 403);

  // Like a new expense: splits must add up, everyone must be in the group.
  const wrongSum = await call('PATCH', `/expenses/${id}`, { as: rishi, body: { ...body, amount: 400 } });
  assert.equal(wrongSum.status, 400);
  assert.match(wrongSum.body.message, /add up/);
  const outsider = await call('PATCH', `/expenses/${id}`, { as: rishi, body: { ...body, paidBy: String(stranger._id) } });
  assert.equal(outsider.status, 400);
  const noPayer = await call('PATCH', `/expenses/${id}`, { as: rishi, body: { description: 'Cab', amount: 300 } });
  assert.equal(noPayer.status, 400);
  assert.equal((await Expense.findById(id).lean()).amount, 360);
  assert.equal((await call('PATCH', `/expenses/${new mongoose.Types.ObjectId()}`, { as: rishi, body })).status, 404);
});

withDb('once someone has paid their share, the money stays; the name and category can still change', async () => {
  const { rishi, aman, meera, group } = await flat();
  const made = await addExpense(rishi, group, {
    description: 'Groceries',
    amount: 600,
    paidBy: String(rishi._id),
    participants: [String(rishi._id), String(aman._id), String(meera._id)],
    category: 'food',
  });
  const id = made.data.expense._id;
  assert.equal((await call('POST', `/expenses/${id}/settle`, { as: aman, body: {} })).status, 200);

  const same = {
    description: 'Big Basket order',
    amount: 600,
    paidBy: String(rishi._id),
    participants: [String(rishi._id), String(aman._id), String(meera._id)],
    category: 'shopping',
  };
  const renamed = await call('PATCH', `/expenses/${id}`, { as: rishi, body: same });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  assert.equal(renamed.data.expense.description, 'Big Basket order');
  assert.equal(renamed.data.expense.category, 'shopping');
  const amansShare = renamed.data.expense.splits.find((s) => s.user.name === 'Aman');
  assert.equal(amansShare.settled, true);

  const bigger = await call('PATCH', `/expenses/${id}`, { as: rishi, body: { ...same, amount: 900 } });
  assert.equal(bigger.status, 409);
  assert.equal(bigger.body.code, 'EXPENSE_HAS_PAYMENTS');
  assert.equal((await Expense.findById(id).lean()).amount, 600);
});

withDb('a group expense keeps its bill photo and says who added it', async () => {
  const { rishi, aman, group } = await flat();
  const photo = '/uploads/splix/receipts/bill-1.jpg';
  const body = {
    description: 'Groceries',
    amount: 600,
    paidBy: String(rishi._id),
    participants: [String(rishi._id), String(aman._id)],
    category: 'food',
  };
  const made = await addExpense(rishi, group, { ...body, receipt: photo });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.data.expense._id;
  assert.equal(made.data.expense.receipt, photo);
  assert.equal(String(made.data.expense.createdBy), String(rishi._id));

  // The other member sees it in the list and on its own page.
  const list = await call('GET', `/groups/${group._id}/expenses`, { as: aman });
  const row = list.data.expenses.find((e) => String(e._id) === String(id));
  assert.equal(row.receipt, photo);
  assert.equal(String(row.createdBy), String(rishi._id));
  const one = await call('GET', `/expenses/${id}`, { as: aman });
  assert.equal(one.data.expense.receipt, photo);
  assert.equal(String(one.data.expense.createdBy._id), String(rishi._id));

  // An edit without it keeps it; a new link replaces it; null removes it.
  let edited = await call('PATCH', `/expenses/${id}`, { as: rishi, body: { ...body, description: 'Big Basket' } });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(edited.data.expense.receipt, photo);
  edited = await call('PATCH', `/expenses/${id}`, { as: rishi, body: { ...body, receipt: 'https://cdn.example.com/bill-2.jpg' } });
  assert.equal(edited.data.expense.receipt, 'https://cdn.example.com/bill-2.jpg');
  edited = await call('PATCH', `/expenses/${id}`, { as: rishi, body: { ...body, receipt: null } });
  assert.equal(edited.data.expense.receipt, null);

  // Not a link: refused. An expense without one answers null.
  const bad = await addExpense(rishi, group, { ...body, receipt: 'bill.jpg' });
  assert.equal(bad.status, 400);
  const plain = await addExpense(rishi, group, body);
  assert.equal(plain.data.expense.receipt, null);
});

withDb('a Just me expense is still edited with its own fields', async () => {
  const { rishi, aman } = await flat();
  const made = await call('POST', '/expenses', { as: rishi, body: { amount: 250, description: 'Lunch', category: 'food' } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.data.expense._id;
  const res = await call('PATCH', `/expenses/${id}`, { as: rishi, body: { amount: 300, note: 'with tip', paidBy: String(aman._id) } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const saved = await PersonalExpense.findById(id).lean();
  assert.equal(saved.amount, 300);
  assert.equal(saved.note, 'with tip');
  assert.equal('paidBy' in saved, false);
  // Nobody else can see or change it.
  assert.equal((await call('PATCH', `/expenses/${id}`, { as: aman, body: { amount: 1 } })).status, 404);
});
