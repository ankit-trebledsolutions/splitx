require('../testkit/safeEnv');

/**
 * An account that does not exist stays that way until its owner signs up.
 *
 *   - Signing in with an email nobody registered (or one an admin deleted)
 *     answers NO_ACCOUNT, so the app can offer sign-up with the email filled in.
 *   - Google from the Log in screen (intent 'login') makes no account for
 *     somebody new: the app asks first. From Sign up, or from an older build
 *     that sends no intent, it still does.
 *   - An admin delete refused for open expenses goes through with force=true,
 *     and the open money involving the person goes with it.
 *
 * Needs MongoDB on 127.0.0.1:27017 (skipped otherwise), like securityFixes.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);
const app = require('../src/app');
const User = require('../src/models/User');
const Group = require('../src/models/Group');
const Expense = require('../src/models/Expense');

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_account_gone';
const PASSWORD = 'Passw0rd!x';
let db = false;
let server;
let base;

const sign = (payload) => jwt.sign(payload, env.jwtSecret, { expiresIn: '1h' });

const call = async (method, url, { token, body } = {}) => {
  const res = await fetch(base + url, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

let n = 0;
const makeUser = (fields = {}) => {
  n += 1;
  return User.create({ name: `Person ${n}`, email: `gone${n}@example.test`, password: PASSWORD, ...fields });
};

const withDb = (name, run) =>
  test(name, async (t) => {
    if (!db) {
      t.skip('no MongoDB on 127.0.0.1:27017');
      return;
    }
    await run(t);
  });

const googleSays = (t, { sub, email, name = 'Google Name' }) => {
  if (!env.googleClientIds.includes('test-google-client')) env.googleClientIds.push('test-google-client');
  t.mock.method(OAuth2Client.prototype, 'verifyIdToken', async () => ({
    getPayload: () => ({ sub, email, email_verified: true, name, picture: null }),
  }));
};

test.before(async () => {
  try {
    await mongoose.connect(DB_URI, { serverSelectionTimeoutMS: 2000 });
    await mongoose.connection.dropDatabase();
    db = true;
  } catch (err) {
    console.log(`accountGone database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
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

// --- Signing in to an account that is not there ------------------------------

withDb('an email with no account answers NO_ACCOUNT with the email, not "invalid password"', async () => {
  const res = await call('POST', '/api/v1/auth/login', {
    body: { email: 'Nobody@Example.test', password: 'whatever1' },
  });
  assert.equal(res.status, 404);
  assert.equal(res.body.code, 'NO_ACCOUNT');
  assert.equal(res.body.email, 'nobody@example.test');
});

withDb('a wrong password on a real account is still just "invalid"', async () => {
  const user = await makeUser();
  const res = await call('POST', '/api/v1/auth/login', { body: { email: user.email, password: 'wrong-one-1' } });
  assert.equal(res.status, 401);
  assert.equal(res.body.code, undefined);
});

withDb('an account deleted by an admin signs in as "no account"', async () => {
  const user = await makeUser();
  await User.deleteOne({ _id: user._id });
  const res = await call('POST', '/api/v1/auth/login', { body: { email: user.email, password: PASSWORD } });
  assert.equal(res.status, 404);
  assert.equal(res.body.code, 'NO_ACCOUNT');
});

// --- Google from the Log in screen ------------------------------------------

withDb('Google from Log in makes no account for somebody new', async (t) => {
  googleSays(t, { sub: 'google-new-login', email: 'newcomer@example.test', name: 'New Comer' });
  const res = await call('POST', '/api/v1/auth/google', { body: { idToken: 'x', intent: 'login' } });
  assert.equal(res.status, 404);
  assert.equal(res.body.code, 'NO_ACCOUNT');
  assert.equal(res.body.email, 'newcomer@example.test');
  assert.equal(res.body.name, 'New Comer');
  assert.equal(await User.countDocuments({ email: 'newcomer@example.test' }), 0);
});

withDb('saying yes (intent signup) makes it; so does an older build that sends no intent', async (t) => {
  googleSays(t, { sub: 'google-yes', email: 'yes@example.test' });
  const yes = await call('POST', '/api/v1/auth/google', { body: { idToken: 'x', intent: 'signup' } });
  assert.equal(yes.status, 200);
  assert.ok(yes.body.data.token);

  t.mock.restoreAll();
  googleSays(t, { sub: 'google-old-build', email: 'oldbuild@example.test' });
  const old = await call('POST', '/api/v1/auth/google', { body: { idToken: 'x' } });
  assert.equal(old.status, 200);
  assert.equal(await User.countDocuments({ email: 'oldbuild@example.test' }), 1);
});

withDb('Google from Log in still signs in an existing account, matched by email', async (t) => {
  const user = await makeUser({ emailVerified: true });
  googleSays(t, { sub: 'google-existing', email: user.email });
  const res = await call('POST', '/api/v1/auth/google', { body: { idToken: 'x', intent: 'login' } });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.user._id, String(user._id));
});

withDb('an unknown intent is refused', async (t) => {
  googleSays(t, { sub: 'google-odd', email: 'odd@example.test' });
  const res = await call('POST', '/api/v1/auth/google', { body: { idToken: 'x', intent: 'maybe' } });
  assert.equal(res.status, 400);
});

// --- Admin delete with money still open --------------------------------------

withDb('an admin delete refused for open expenses goes through when confirmed a second time', async () => {
  const staff = await makeUser({ role: 'super_admin', emailVerified: true });
  const adminToken = sign({ sub: String(staff._id), scope: 'admin' });
  const leaving = await makeUser({ emailVerified: true });
  const staying = await makeUser({ emailVerified: true });
  const group = await Group.create({
    name: 'Goa trip',
    createdBy: staying._id,
    admin: staying._id,
    members: [leaving._id, staying._id],
  });
  // `staying` paid 300; `leaving` still owes their 100.
  const owed = await Expense.create({
    group: group._id,
    description: 'Dinner',
    amount: 300,
    paidBy: staying._id,
    createdBy: staying._id,
    splits: [
      { user: staying._id, amount: 200, settled: true },
      { user: leaving._id, amount: 100, settled: false },
    ],
  });
  // `leaving` paid 90; `staying` still owes them 45.
  await Expense.create({
    group: group._id,
    description: 'Taxi',
    amount: 90,
    paidBy: leaving._id,
    createdBy: leaving._id,
    splits: [
      { user: leaving._id, amount: 45, settled: true },
      { user: staying._id, amount: 45, settled: false },
    ],
  });

  const first = await call('DELETE', `/api/v1/admin/users/${leaving._id}`, { token: adminToken });
  assert.equal(first.status, 409);
  assert.equal(first.body.code, 'USER_HAS_SHARED_EXPENSES');
  assert.equal(first.body.canForce, true);
  assert.deepEqual(first.body.blocked.map((g) => [g.name, g.expenses]), [['Goa trip', 2]]);
  assert.ok(await User.exists({ _id: leaving._id }));

  const forced = await call('DELETE', `/api/v1/admin/users/${leaving._id}?force=true`, { token: adminToken });
  assert.equal(forced.status, 200);
  assert.equal(await User.exists({ _id: leaving._id }), null);

  // What they paid is gone; their open share of what others paid is taken out.
  assert.equal(await Expense.countDocuments({ paidBy: leaving._id }), 0);
  const after = await Expense.findById(owed._id).lean();
  assert.equal(after.amount, 200);
  assert.deepEqual(after.splits.map((s) => String(s.user)), [String(staying._id)]);
  // The group carries on without them.
  const left = await Group.findById(group._id).lean();
  assert.deepEqual(left.members.map(String), [String(staying._id)]);
  // And their email is free: signing in says there is no account.
  const login = await call('POST', '/api/v1/auth/login', { body: { email: leaving.email, password: PASSWORD } });
  assert.equal(login.body.code, 'NO_ACCOUNT');
});

withDb('force=false is the same as no force', async () => {
  const staff = await makeUser({ role: 'super_admin', emailVerified: true });
  const adminToken = sign({ sub: String(staff._id), scope: 'admin' });
  const a = await makeUser({ emailVerified: true });
  const b = await makeUser({ emailVerified: true });
  const group = await Group.create({ name: 'Flat', createdBy: b._id, admin: b._id, members: [a._id, b._id] });
  await Expense.create({
    group: group._id,
    description: 'Rent',
    amount: 10,
    paidBy: b._id,
    createdBy: b._id,
    splits: [
      { user: b._id, amount: 5, settled: true },
      { user: a._id, amount: 5, settled: false },
    ],
  });
  const res = await call('DELETE', `/api/v1/admin/users/${a._id}?force=false`, { token: adminToken });
  assert.equal(res.status, 409);
});
