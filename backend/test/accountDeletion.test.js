require('../testkit/safeEnv');

/**
 * DELETE /users/me (a person deletes their own account) and the Sign in with
 * Apple changes that go with it: Rishi's body ({ identityToken, fullName,
 * email, authorizationCode }), accounts Apple shares no email for, and Apple's
 * token kept so it can be revoked on deletion.
 *
 * Apple and Firebase are replaced by fakes; nothing leaves this machine. The
 * database tests use a local MongoDB (127.0.0.1:27017) in their own database
 * and are skipped when none answers.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);

const appleSignIn = require('../src/services/appleSignIn.service');
const appleRevoke = require('../src/services/appleRevoke.service');
const firebaseAuth = require('../src/services/firebaseAuth.service');
const testers = require('../src/integrations/testers');
const { BY_KEY } = require('../src/integrations/definitions');
const app = require('../src/app');
const User = require('../src/models/User');
const Group = require('../src/models/Group');
const Expense = require('../src/models/Expense');
const Payment = require('../src/models/Payment');
const Task = require('../src/models/Task');
const Reminder = require('../src/models/Reminder');
const PersonalExpense = require('../src/models/PersonalExpense');
const Notification = require('../src/models/Notification');
const Photo = require('../src/models/Photo');

// --- Fakes ---------------------------------------------------------------------

// "apple:<sub>:<email or ->" is a genuine Apple identity token.
const realVerify = appleSignIn.verifyIdentityToken;
appleSignIn.verifyIdentityToken = async (token) => {
  const match = /^apple:([^:]+):(.*)$/.exec(token);
  if (!match) throw new Error('not genuine');
  const email = match[2] === '-' ? null : match[2];
  return { appleId: match[1], email, emailVerified: Boolean(email) };
};

// Apple's token and revoke endpoints.
const appleCalls = [];
appleRevoke.outside.post = async (path, form) => {
  appleCalls.push({ path, form });
  if (path === '/auth/token') {
    if (form.code === 'daizo-connection-test') return { status: 400, body: { error: 'invalid_grant' } };
    if (!form.code.startsWith('code-')) return { status: 400, body: { error: 'invalid_grant' } };
    return { status: 200, body: { refresh_token: `refresh-for-${form.code}`, access_token: 'access' } };
  }
  return { status: 200, body: {} };
};

const { privateKey: appleKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const APPLE_P8 = appleKey.export({ type: 'pkcs8', format: 'pem' });
const withAppleKey = () => {
  env.apple.signInKeyId = 'KEY1234567';
  env.apple.signInTeamId = 'TEAM123456';
  env.apple.signInPrivateKey = APPLE_P8;
};
const withoutAppleKey = () => {
  env.apple.signInKeyId = '';
  env.apple.signInTeamId = '';
  env.apple.signInPrivateKey = '';
};

// Firebase: a key that parses, and a fake account removal.
const { privateKey: fbKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const FIREBASE_KEY = JSON.stringify({
  type: 'service_account',
  project_id: 'splix-e3191',
  private_key: fbKey.export({ type: 'pkcs8', format: 'pem' }),
  client_email: 'firebase-adminsdk-fbsvc@splix-e3191.iam.gserviceaccount.com',
});
const firebaseRemoved = [];
firebaseAuth.outside.deleteByPhone = async (_account, phone) => {
  firebaseRemoved.push(phone);
  return true;
};

test.after(() => {
  appleSignIn.verifyIdentityToken = realVerify;
  withoutAppleKey();
  env.firebase.serviceAccount = '';
});

// --- Rules (no database) -------------------------------------------------------

test('the client secret is a short ES256 note from the team, for our app, to Apple', () => {
  const cfg = appleRevoke.configFrom({ keyId: 'KEY1234567', teamId: 'TEAM123456', privateKey: APPLE_P8 });
  assert.ok(cfg);
  const secret = appleRevoke.clientSecret(cfg, Date.UTC(2026, 11, 7));
  const { header, payload } = jwt.decode(secret, { complete: true });
  assert.equal(header.alg, 'ES256');
  assert.equal(header.kid, 'KEY1234567');
  assert.equal(payload.iss, 'TEAM123456');
  assert.equal(payload.sub, 'com.daizo.app');
  assert.equal(payload.aud, 'https://appleid.apple.com');
  assert.equal(payload.exp - payload.iat, 300);
  // The same key pasted on one line, as the panel keeps it, works the same.
  const oneLine = BY_KEY.appleSignIn.fields.find((f) => f.key === 'privateKey').normalize(APPLE_P8);
  assert.ok(appleRevoke.configFrom({ keyId: 'KEY1234567', teamId: 'TEAM123456', privateKey: oneLine }));
  assert.equal(appleRevoke.configFrom({ keyId: 'KEY1234567', teamId: 'TEAM123456', privateKey: 'nonsense' }), null);
});

test('the panel test: Apple accepting the key, refusing it, or not answering', async () => {
  const values = { keyId: 'KEY1234567', teamId: 'TEAM123456', privateKey: APPLE_P8 };
  assert.equal((await testers.appleSignIn(values)).ok, true);

  const real = appleRevoke.outside.post;
  appleRevoke.outside.post = async () => ({ status: 400, body: { error: 'invalid_client' } });
  const refused = await testers.appleSignIn(values);
  assert.equal(refused.ok, false);
  assert.match(refused.message, /did not accept/);
  appleRevoke.outside.post = async () => {
    throw new Error('network down');
  };
  assert.equal((await testers.appleSignIn(values)).ok, false);
  appleRevoke.outside.post = real;

  assert.equal((await testers.appleSignIn({ keyId: 'KEY1234567' })).ok, false);
});

test('without a key nothing is kept or revoked, and nothing throws', async () => {
  withoutAppleKey();
  assert.equal(await appleRevoke.tokenToKeep('code-1'), null);
  assert.equal(await appleRevoke.revokeForDeletion({ authorizationCode: 'code-1' }), 'no-key');
});

// --- Through the API -------------------------------------------------------------

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_account_deletion';
let db = false;
let server;
let base;

test.before(async () => {
  try {
    await mongoose.connect(DB_URI, { serverSelectionTimeoutMS: 2000 });
    await mongoose.connection.dropDatabase();
    await User.syncIndexes();
    db = true;
  } catch (err) {
    console.log(`account deletion database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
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
    appleCalls.length = 0;
    firebaseRemoved.length = 0;
    withAppleKey();
    env.firebase.serviceAccount = FIREBASE_KEY;
    await run(t);
  });

const sign = (userId) => jwt.sign({ sub: String(userId) }, env.jwtSecret, { expiresIn: '1h' });

const call = async (method, url, { as, token, body } = {}) => {
  const auth = token || (as ? sign(as._id) : null);
  const res = await fetch(`${base}/api/v1${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json, data: json?.data };
};

let counter = 0;
const person = (extra = {}) => {
  counter += 1;
  return User.create({
    name: `Person ${counter}`,
    email: `person${counter}@example.com`,
    password: 'password123',
    emailVerified: true,
    username: `person${counter}`,
    phone: `+9198110000${String(counter).padStart(2, '0')}`,
    ...extra,
  });
};

// One shared trip: Asha paid 900 for three, Ben paid 300 for two, nobody has
// settled, and Asha paid Ben 50 back.
const sharedTrip = async () => {
  const asha = await person({ pushTokens: ['ExponentPushToken[asha]'] });
  const ben = await person();
  const chen = await person();
  const group = await Group.create({
    name: 'Goa',
    members: [asha._id, ben._id, chen._id],
    createdBy: asha._id,
    admin: asha._id,
  });
  const dinner = await Expense.create({
    group: group._id,
    description: 'Dinner',
    amount: 900,
    paidBy: asha._id,
    createdBy: asha._id,
    splits: [
      { user: asha._id, amount: 300 },
      { user: ben._id, amount: 300 },
      { user: chen._id, amount: 300 },
    ],
  });
  const taxi = await Expense.create({
    group: group._id,
    description: 'Taxi',
    amount: 300,
    paidBy: ben._id,
    createdBy: ben._id,
    splits: [
      { user: asha._id, amount: 150 },
      { user: ben._id, amount: 150 },
    ],
  });
  await Payment.create({ group: group._id, from: asha._id, to: ben._id, amount: 50, createdBy: asha._id });
  return { asha, ben, chen, group, dinner, taxi };
};

const netOf = (balances) => Object.fromEntries(balances.map((b) => [b.user.name, b.net]));

withDb('deleting an account keeps every shared amount, shows "Deleted user", and clears the person', async () => {
  const { asha, ben, chen, group, dinner, taxi } = await sharedTrip();
  // Asha's own things, and shared ones.
  const alone = await Group.create({ name: 'Just Asha', members: [asha._id], createdBy: asha._id, admin: asha._id });
  await PersonalExpense.create({ owner: asha._id, amount: 120, description: 'Coffee' });
  const hers = await Task.create({ group: group._id, title: 'Book hotel', assignees: [asha._id], createdBy: ben._id });
  const both = await Task.create({ group: group._id, title: 'Pack', assignees: [asha._id, ben._id], createdBy: ben._id });
  const mine = await Task.create({ title: 'Gym', owner: asha._id, createdBy: asha._id });
  const set = await Reminder.create({ group: group._id, title: 'Check-in', remindAt: new Date(Date.now() + 864e5), createdBy: asha._id });
  const forBoth = await Reminder.create({
    group: group._id,
    title: 'Airport',
    remindAt: new Date(Date.now() + 864e5),
    createdBy: ben._id,
    audience: 'assignees',
    assignees: [asha._id, ben._id],
  });
  await Notification.create({ user: asha._id, type: 'expense_added', title: 'New expense' }).catch(() => {});

  const before = await call('GET', `/groups/${group._id}/balances`, { as: ben });
  assert.equal(before.status, 200, JSON.stringify(before.body));
  const netBefore = netOf(before.data.balances);

  const token = sign(asha._id);
  const res = await call('DELETE', '/users/me', { token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body, { success: true });

  // The others' money is exactly as it was; Asha's name is now "Deleted user".
  const after = await call('GET', `/groups/${group._id}/balances`, { as: ben });
  assert.equal(after.status, 200);
  const netAfter = netOf(after.data.balances);
  assert.equal(netAfter['Deleted user'], netBefore[asha.name]);
  assert.equal(netAfter[ben.name], netBefore[ben.name]);
  assert.equal(netAfter[chen.name], netBefore[chen.name]);
  assert.equal((await Expense.findById(dinner._id)).amount, 900);
  assert.equal((await Expense.findById(taxi._id)).splits.length, 2);
  assert.equal(await Payment.countDocuments({ group: group._id }), 1);

  const list = await call('GET', `/groups/${group._id}/expenses`, { as: chen });
  assert.equal(list.status, 200);
  const shownDinner = list.data.expenses.find((e) => e.description === 'Dinner');
  assert.equal(shownDinner.paidBy.name, 'Deleted user');
  // Nobody else's email is ever sent (privacy brief, Dec 2026).
  assert.equal(shownDinner.paidBy.email, undefined);

  // Out of the group; the creator left, so the first member still there runs it.
  const g = await Group.findById(group._id);
  assert.deepEqual(g.members.map(String), [String(ben._id), String(chen._id)]);
  assert.equal(String(g.admin), String(ben._id));
  assert.equal(await Group.countDocuments({ _id: alone._id }), 0);

  // Her own things are gone; shared ones lose her.
  assert.equal(await PersonalExpense.countDocuments({ owner: asha._id }), 0);
  assert.equal(await Task.countDocuments({ _id: { $in: [hers._id, mine._id] } }), 0);
  assert.deepEqual((await Task.findById(both._id)).assignees.map(String), [String(ben._id)]);
  assert.equal(await Reminder.countDocuments({ _id: set._id }), 0);
  assert.deepEqual((await Reminder.findById(forBoth._id)).assignees.map(String), [String(ben._id)]);
  assert.equal(await Notification.countDocuments({ user: asha._id }), 0);

  // The row is an empty shell.
  const shell = await User.findById(asha._id).select('+password +pushTokens +appleRefreshToken').lean();
  assert.equal(shell.name, 'Deleted user');
  for (const field of ['email', 'password', 'username', 'phone', 'phoneKey', 'verifiedPhone', 'googleId', 'appleId', 'inviteCode']) {
    assert.equal(shell[field], undefined, field);
  }
  assert.deepEqual(shell.pushTokens, []);
  assert.ok(shell.deletedAt);

  // Her session is over, with a code the app can act on.
  const me = await call('GET', '/auth/me', { token });
  assert.equal(me.status, 401);
  assert.equal(me.body.code, 'ACCOUNT_DELETED');
  assert.equal((await call('DELETE', '/users/me', { token })).status, 401);

  // The same email signs up as somebody new.
  const again = await call('POST', '/auth/register', {
    body: { name: 'Asha Again', email: asha.email, password: 'password123' },
  });
  assert.equal(again.status, 201, JSON.stringify(again.body));
  assert.equal(await User.countDocuments({ email: asha.email }), 1);
});

withDb('a phone account: Firebase forgets the number, and the number signs up again as a new account', async () => {
  const phone = '+919822200001';
  firebaseAuth.outside.verifyIdToken = async (_a, idToken) => ({ uid: 'u1', phone_number: idToken.slice(4) });
  const first = await call('POST', '/auth/phone', { body: { idToken: `tok:${phone}` } });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const firstId = first.data.user._id;

  const res = await call('DELETE', '/users/me', { token: first.data.token });
  assert.equal(res.status, 200);
  assert.deepEqual(firebaseRemoved, [phone]);

  const second = await call('POST', '/auth/phone', { body: { idToken: `tok:${phone}` } });
  assert.equal(second.status, 200);
  assert.notEqual(second.data.user._id, firstId);
  assert.equal(second.data.user.needsName, true);
});

withDb('Sign in with Apple takes Rishi\'s body: fullName as text or object, email ignored, code kept', async () => {
  const text = await call('POST', '/auth/apple', {
    body: { identityToken: 'apple:sub-1:riya@example.com', fullName: 'Riya Sen', email: 'someone-else@example.com', authorizationCode: 'code-a' },
  });
  assert.equal(text.status, 200, JSON.stringify(text.body));
  assert.equal(text.body.success, true);
  assert.ok(text.data.token);
  assert.equal(text.data.user.name, 'Riya Sen');
  // The address comes from Apple's token, never from the app.
  assert.equal(text.data.user.email, 'riya@example.com');
  // The code was swapped for a token, kept sealed.
  assert.deepEqual(appleCalls.map((c) => c.path), ['/auth/token']);
  const kept = await User.findById(text.data.user._id).select('+appleRefreshToken').lean();
  assert.ok(kept.appleRefreshToken);
  assert.ok(!kept.appleRefreshToken.includes('refresh-for-code-a'));
  assert.equal(text.data.user.appleRefreshToken, undefined);

  const object = await call('POST', '/auth/apple', {
    body: { identityToken: 'apple:sub-2:arjun@example.com', fullName: { givenName: 'Arjun', familyName: 'Mehta', middleName: null } },
  });
  assert.equal(object.data.user.name, 'Arjun Mehta');

  // Signing in again: the same account; no name or email needed.
  const back = await call('POST', '/auth/apple', { body: { identityToken: 'apple:sub-1:-' } });
  assert.equal(back.status, 200);
  assert.equal(back.data.user._id, text.data.user._id);
  assert.equal(back.data.user.name, 'Riya Sen');
});

withDb('Apple shares no email: the account is made anyway, and Complete Profile asks for a name', async () => {
  const res = await call('POST', '/auth/apple', { body: { identityToken: 'apple:sub-3:-' } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.data.user.email, null);
  assert.equal(res.data.user.needsName, true);

  const relay = await call('POST', '/auth/apple', { body: { identityToken: 'apple:sub-4:x7h2k9@privaterelay.appleid.com' } });
  assert.equal(relay.data.user.email, 'x7h2k9@privaterelay.appleid.com');
  assert.equal(relay.data.user.needsName, true);
});

withDb('a fake Apple token is refused and makes nothing', async () => {
  const count = await User.countDocuments();
  const res = await call('POST', '/auth/apple', { body: { identityToken: 'forged' } });
  assert.equal(res.status, 401);
  assert.equal(await User.countDocuments(), count);
});

withDb('deleting an Apple account revokes it with Apple: the kept token, or a fresh code', async () => {
  const kept = await call('POST', '/auth/apple', { body: { identityToken: 'apple:sub-5:kim@example.com', authorizationCode: 'code-k' } });
  appleCalls.length = 0;
  assert.equal((await call('DELETE', '/users/me', { token: kept.data.token })).status, 200);
  assert.deepEqual(appleCalls.map((c) => c.path), ['/auth/revoke']);
  assert.equal(appleCalls[0].form.token, 'refresh-for-code-k');
  assert.equal(appleCalls[0].form.token_type_hint, 'refresh_token');

  // Signed in before the key was set up: the app sends a fresh code instead.
  withoutAppleKey();
  const early = await call('POST', '/auth/apple', { body: { identityToken: 'apple:sub-6:lee@example.com', authorizationCode: 'code-lost' } });
  withAppleKey();
  appleCalls.length = 0;
  const res = await call('DELETE', '/users/me', { token: early.data.token, body: { authorizationCode: 'code-fresh' } });
  assert.equal(res.status, 200);
  assert.deepEqual(appleCalls.map((c) => c.path), ['/auth/token', '/auth/revoke']);
  assert.equal(appleCalls[1].form.token, 'refresh-for-code-fresh');

  // The same Apple ID afterwards: a brand-new account.
  const again = await call('POST', '/auth/apple', { body: { identityToken: 'apple:sub-6:lee@example.com' } });
  assert.equal(again.status, 200);
  assert.notEqual(again.data.user._id, early.data.user._id);
});

withDb('Apple failing does not stop the deletion', async () => {
  const user = await call('POST', '/auth/apple', { body: { identityToken: 'apple:sub-7:mo@example.com' } });
  const real = appleRevoke.outside.post;
  appleRevoke.outside.post = async () => {
    throw new Error('Apple is down');
  };
  const res = await call('DELETE', '/users/me', { token: user.data.token, body: { authorizationCode: 'code-x' } });
  appleRevoke.outside.post = real;
  assert.equal(res.status, 200);
  assert.ok((await User.findById(user.data.user._id)).deletedAt);
});

withDb('admin accounts are deleted from the panel, not the app; deleted ones leave the panel list', async () => {
  const staff = await person({ role: 'admin' });
  const res = await call('DELETE', '/users/me', { as: staff });
  assert.equal(res.status, 403);
  assert.ok(!(await User.findById(staff._id)).deletedAt);

  const { buildListQuery } = require('../src/services/admin.service');
  const deleted = await person();
  await call('DELETE', '/users/me', { as: deleted });
  const listed = await User.find(buildListQuery({ role: 'user', viewerRole: 'super_admin' })).select('_id').lean();
  assert.ok(!listed.some((u) => String(u._id) === String(deleted._id)));
});

withDb('a photo tag of the person goes; the album photo stays', async () => {
  const { asha, ben, group } = await sharedTrip();
  const photo = await Photo.create({
    group: group._id,
    uploadedBy: ben._id,
    url: 'https://example.com/p.jpg',
    taggedMembers: [asha._id, ben._id],
  });
  await call('DELETE', '/users/me', { as: asha });
  const after = await Photo.findById(photo._id);
  assert.ok(after);
  assert.deepEqual(after.taggedMembers.map(String), [String(ben._id)]);
});
