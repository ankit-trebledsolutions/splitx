require('../testkit/safeEnv');

/**
 * Buying credits: POST /webhooks/revenuecat (Daizo Step 10). Credits are added
 * only when RevenueCat, proven by the Authorization header, reports a
 * purchase of a pack set in the admin panel. The database tests use a local
 * MongoDB in their own database and are skipped without one.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);

const revenuecat = require('../src/services/revenuecat.service');
const testers = require('../src/integrations/testers');
const app = require('../src/app');
const User = require('../src/models/User');
const Wallet = require('../src/models/Wallet');
const CreditTransaction = require('../src/models/CreditTransaction');

const SECRET = 'rc-webhook-secret-0123456789-abcdef';
const withConfig = (extra = {}) => {
  env.revenuecat.webhookAuth = SECRET;
  env.revenuecat.packs = 'daizo_credits_100=100, daizo_credits_500=550';
  env.revenuecat.acceptSandbox = 1;
  Object.assign(env.revenuecat, extra);
};
const withoutConfig = () => {
  env.revenuecat.webhookAuth = '';
  env.revenuecat.packs = '';
};
test.after(withoutConfig);

test('credit packs are read from "product=credits, ..."', () => {
  const packs = revenuecat.packsOf(' daizo_credits_100 = 100,daizo_credits_500=550, broken, zero=0');
  assert.deepEqual([...packs], [
    ['daizo_credits_100', 100],
    ['daizo_credits_500', 550],
  ]);
});

test('the header must match, with or without "Bearer"', () => {
  withConfig();
  assert.equal(revenuecat.isGenuine(SECRET), true);
  assert.equal(revenuecat.isGenuine(`Bearer ${SECRET}`), true);
  assert.equal(revenuecat.isGenuine('wrong'), false);
  assert.equal(revenuecat.isGenuine(undefined), false);
  withoutConfig();
  assert.equal(revenuecat.isGenuine(SECRET), false);
});

test('the panel check lists what each pack adds', async () => {
  const good = await testers.revenuecat({ webhookAuth: SECRET, packs: 'daizo_credits_100=100' });
  assert.equal(good.ok, true);
  assert.match(good.message, /daizo_credits_100: 100 credits/);
  assert.equal((await testers.revenuecat({ webhookAuth: SECRET, packs: '' })).ok, false);
  assert.equal((await testers.revenuecat({ packs: 'a=1' })).ok, false);
});

// --- Through the API -------------------------------------------------------------

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_revenuecat';
let db = false;
let server;
let base;

test.before(async () => {
  try {
    await mongoose.connect(DB_URI, { serverSelectionTimeoutMS: 2000 });
    await mongoose.connection.dropDatabase();
    await CreditTransaction.syncIndexes();
    db = true;
  } catch (err) {
    console.log(`revenuecat database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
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
    withConfig();
    await run(t);
  });

const send = async (event, auth = SECRET) => {
  const res = await fetch(`${base}/api/v1/webhooks/revenuecat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) },
    body: JSON.stringify({ api_version: '1.0', event }),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

let counter = 0;
const buyer = () => {
  counter += 1;
  return User.create({ name: `Buyer ${counter}`, email: `buyer${counter}@example.com`, password: 'password123', emailVerified: true });
};

const purchase = (user, extra = {}) => ({
  id: `evt_${Math.random().toString(36).slice(2)}`,
  type: 'NON_RENEWING_PURCHASE',
  app_user_id: String(user._id),
  original_app_user_id: '$RCAnonymousID:abc',
  aliases: ['$RCAnonymousID:abc', String(user._id)],
  product_id: 'daizo_credits_500',
  store: 'PLAY_STORE',
  environment: 'PRODUCTION',
  transaction_id: `GPA.${Math.random().toString(36).slice(2)}`,
  ...extra,
});

const paidOf = async (user) => (await Wallet.findOne({ user: user._id }).lean())?.paid ?? 0;

withDb('a purchase adds its pack once, however often RevenueCat sends it', async () => {
  const user = await buyer();
  const event = purchase(user);
  const first = await send(event);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.deepEqual(first.body.data, { result: 'credited', credits: 550 });
  const before = await paidOf(user);
  assert.equal((await send(event)).status, 200);
  assert.equal(await paidOf(user), before);
  const rows = await CreditTransaction.find({ user: user._id, type: 'purchase' }).lean();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].paid, 550);
  assert.equal(rows[0].note, 'Google Play: daizo_credits_500');
});

withDb('only RevenueCat can add credits: a wrong or missing header is 401', async () => {
  const user = await buyer();
  assert.equal((await send(purchase(user), 'guess')).status, 401);
  assert.equal((await send(purchase(user), null)).status, 401);
  assert.equal(await CreditTransaction.countDocuments({ user: user._id, type: 'purchase' }), 0);
  withoutConfig();
  assert.equal((await send(purchase(user))).status, 503);
});

withDb('unknown products, unknown people, other events and switched-off test purchases add nothing', async () => {
  const user = await buyer();
  const ignored = async (event) => {
    const res = await send(event);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.result, 'ignored');
  };
  await ignored(purchase(user, { product_id: 'daizo_pro_monthly' }));
  await ignored(purchase(user, { app_user_id: '$RCAnonymousID:zzz', aliases: [], original_app_user_id: 'x' }));
  await ignored(purchase(user, { type: 'RENEWAL' }));
  await ignored({ id: 'evt_test', type: 'TEST' });
  env.revenuecat.acceptSandbox = 0;
  await ignored(purchase(user, { environment: 'SANDBOX' }));
  assert.equal(await CreditTransaction.countDocuments({ user: user._id, type: 'purchase' }), 0);
});

withDb('a test purchase counts while test purchases are on; a refund takes the credits back', async () => {
  const user = await buyer();
  const event = purchase(user, { environment: 'SANDBOX', store: 'APP_STORE', product_id: 'daizo_credits_100' });
  assert.equal((await send(event)).body.data.result, 'credited');
  const paid = await paidOf(user);
  const refund = await send({ ...event, id: 'evt_refund', type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT' });
  assert.deepEqual(refund.body.data, { result: 'refunded', credits: 100 });
  assert.equal(await paidOf(user), paid - 100);
  const row = await CreditTransaction.findOne({ user: user._id, type: 'store_refund' }).lean();
  assert.equal(row.paid, -100);
  assert.match(row.note, /App Store refunded daizo_credits_100 \(test purchase\)/);
});
