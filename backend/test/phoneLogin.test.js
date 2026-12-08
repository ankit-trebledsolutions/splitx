require('../testkit/safeEnv');

/**
 * Phone-number sign-in through Firebase (Rishi's spec of 7 Dec 2026):
 * POST /auth/phone, POST /auth/phone/link, the +91 rule for stored numbers,
 * accounts with no email, the Firebase key in the admin panel, and the
 * start-up migration.
 *
 * Firebase is never reached: firebaseAuth.outside is replaced, so a "token"
 * here is whatever the fake says it is. The rules that need no database run
 * always; the rest go through the real routes against a local MongoDB in a
 * database of their own (splix_test_phone, dropped at the end), and are
 * skipped when none answers.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);

const firebaseAuth = require('../src/services/firebaseAuth.service');
const authService = require('../src/services/auth.service');
const testers = require('../src/integrations/testers');
const { BY_KEY } = require('../src/integrations/definitions');
const { normalizePhone, isE164 } = require('../src/utils/phone');
const { buildPhoneLimiter } = require('../src/middleware/guessLimiter');
const { errorHandler } = require('../src/middleware/errorHandler');
const migration = require('../src/migrations/phoneLogin');
const app = require('../src/app');
const User = require('../src/models/User');

// --- A fake Firebase -----------------------------------------------------------

const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const KEY_FILE = JSON.stringify(
  {
    type: 'service_account',
    project_id: 'splix-e3191',
    private_key_id: 'abc123',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    client_email: 'firebase-adminsdk-fbsvc@splix-e3191.iam.gserviceaccount.com',
    client_id: '1234567890',
    auth_uri: 'https://accounts.google.com/o/oauth2/auth',
  },
  null,
  2
);

// "tok:+919876543210" is a genuine token for that number; anything else is
// refused the way Firebase refuses a fake one. Tests swap in other answers.
const fakeError = (code) => Object.assign(new Error(code), { code });
const genuine = async (_account, idToken) => {
  const match = /^tok:(.*)$/.exec(idToken);
  if (!match) throw fakeError('auth/argument-error');
  return { uid: `uid-${match[1]}`, phone_number: match[1] || undefined };
};
firebaseAuth.outside.verifyIdToken = genuine;
const withKey = () => {
  env.firebase.serviceAccount = KEY_FILE;
};
const withoutKey = () => {
  env.firebase.serviceAccount = '';
};

// --- Rules (no database) -----------------------------------------------------

test('Indian mobiles typed any way become +91; numbers with a + keep their country code', () => {
  assert.equal(normalizePhone('9876543210'), '+919876543210');
  assert.equal(normalizePhone('98765 43210'), '+919876543210');
  assert.equal(normalizePhone('098765-43210'), '+919876543210');
  assert.equal(normalizePhone('91 98765 43210'), '+919876543210');
  assert.equal(normalizePhone('+91 98765 43210'), '+919876543210');
  assert.equal(normalizePhone('+1 (415) 555-0100'), '+14155550100');
  // Cannot be placed: kept exactly as typed.
  assert.equal(normalizePhone('5551234'), '5551234');
  assert.equal(normalizePhone('1234567890'), '1234567890');
  assert.equal(normalizePhone('044 2345 6789'), '044 2345 6789');
  assert.equal(normalizePhone(undefined), undefined);
  assert.ok(isE164('+919876543210'));
  assert.ok(!isE164('9876543210'));
});

test('a service-account key file is read, and a wrong file says what is wrong', () => {
  const account = firebaseAuth.parseServiceAccount(KEY_FILE);
  assert.equal(account.projectId, 'splix-e3191');
  assert.match(account.clientEmail, /iam\.gserviceaccount\.com$/);
  assert.match(account.privateKey, /PRIVATE KEY/);

  assert.match(firebaseAuth.parseServiceAccount('not json').error, /not the \.json key file/);
  assert.match(firebaseAuth.parseServiceAccount('{"type":"authorized_user"}').error, /not a service account key/);
  const noKey = JSON.parse(KEY_FILE);
  delete noKey.private_key;
  assert.match(firebaseAuth.parseServiceAccount(JSON.stringify(noKey)).error, /no private key/);
});

test('the admin panel keeps only what checking a sign-in needs, even pasted on one line', () => {
  const field = BY_KEY.firebase.fields[0];
  const oneLine = KEY_FILE.replace(/\n/g, ' ');
  assert.ok(field.pattern.test(oneLine));
  const kept = JSON.parse(field.normalize(oneLine));
  assert.deepEqual(Object.keys(kept).sort(), ['client_email', 'private_key', 'project_id', 'type']);
  assert.equal(kept.private_key, JSON.parse(KEY_FILE).private_key);
  assert.equal(field.type, 'secret');
});

test('the Firebase connection test: accepted, refused, or not reachable', async () => {
  const probe = firebaseAuth.outside.probe;
  try {
    assert.equal((await testers.firebase({ serviceAccount: '' })).ok, false);
    assert.equal((await testers.firebase({ serviceAccount: 'nope' })).ok, false);

    firebaseAuth.outside.probe = async () => {};
    const good = await testers.firebase({ serviceAccount: KEY_FILE });
    assert.equal(good.ok, true);
    assert.match(good.message, /splix-e3191/);

    firebaseAuth.outside.probe = async () => {
      throw fakeError('app/invalid-credential');
    };
    const refused = await testers.firebase({ serviceAccount: KEY_FILE });
    assert.equal(refused.ok, false);
    assert.match(refused.message, /did not accept this key/);

    firebaseAuth.outside.probe = async () => {
      throw new Error('getaddrinfo ENOTFOUND');
    };
    const away = await testers.firebase({ serviceAccount: KEY_FILE });
    assert.equal(away.ok, false);
    assert.match(away.message, /could not be reached/);
  } finally {
    firebaseAuth.outside.probe = probe;
  }
});

test('a token: genuine gives the number; fake, expired or numberless is 401; no key or Firebase down is 503', async () => {
  withoutKey();
  await assert.rejects(firebaseAuth.verifyPhoneToken('tok:+919876543210'), (err) => {
    assert.equal(err.statusCode, 503);
    assert.equal(err.code, 'PHONE_LOGIN_NOT_CONFIGURED');
    return true;
  });

  withKey();
  assert.deepEqual(await firebaseAuth.verifyPhoneToken('tok:+919876543210'), {
    uid: 'uid-+919876543210',
    phone: '+919876543210',
  });

  for (const code of ['auth/argument-error', 'auth/id-token-expired', 'auth/id-token-revoked', 'auth/user-disabled']) {
    firebaseAuth.outside.verifyIdToken = async () => {
      throw fakeError(code);
    };
    // eslint-disable-next-line no-await-in-loop
    await assert.rejects(firebaseAuth.verifyPhoneToken('x'), (err) => err.statusCode === 401 && err.code === 'PHONE_TOKEN_INVALID', code);
  }
  for (const code of ['app/network-error', 'auth/internal-error', 'app/invalid-credential']) {
    firebaseAuth.outside.verifyIdToken = async () => {
      throw fakeError(code);
    };
    // eslint-disable-next-line no-await-in-loop
    await assert.rejects(firebaseAuth.verifyPhoneToken('x'), (err) => err.statusCode === 503, code);
  }
  firebaseAuth.outside.verifyIdToken = genuine;
  // Signed in with Firebase some other way: no confirmed number in the token.
  await assert.rejects(firebaseAuth.verifyPhoneToken('tok:'), (err) => err.statusCode === 401);

  // A broken key in the panel is "not set up", never a crash.
  env.firebase.serviceAccount = '{"type":"service_account"}';
  await assert.rejects(firebaseAuth.verifyPhoneToken('tok:+919876543210'), (err) => err.statusCode === 503);
  withKey();
});

test('an account made by phone needs no email and no password, and says it still needs a name', async () => {
  const user = new User({ name: 'Daizo user', phone: '+919876543210', verifiedPhone: '+919876543210', namePending: true });
  await user.validate();
  const json = user.toJSON();
  assert.equal(json.email, null);
  assert.equal(json.verifiedPhone, '+919876543210');
  assert.equal(json.needsName, true);
  assert.equal(json.profileComplete, false);
  assert.equal(json.namePending, undefined);

  // Still required for an account made with an email.
  await assert.rejects(new User({ name: 'Riya', email: 'riya@example.com' }).validate(), /password/i);
  assert.equal(new User({ name: 'Riya', email: 'r@example.com' }).toJSON().needsName, false);
});

test('the Google client ID from GoogleService-Info.plist is accepted unless switched off', () => {
  const path = require.resolve('../src/config/env');
  const saved = require.cache[path];
  const before = process.env.GOOGLE_FIREBASE_IOS_CLIENT_ID;
  try {
    delete process.env.GOOGLE_FIREBASE_IOS_CLIENT_ID;
    delete require.cache[path];
    assert.ok(
      require('../src/config/env').googleClientIds.includes(
        '65833212507-hvi3joo3qg1r0kikd4f5ms69cmdnrtdu.apps.googleusercontent.com'
      )
    );
    process.env.GOOGLE_FIREBASE_IOS_CLIENT_ID = '-';
    delete require.cache[path];
    assert.equal(require('../src/config/env').googleClientIds.length, 0);
  } finally {
    process.env.GOOGLE_FIREBASE_IOS_CLIENT_ID = before;
    require.cache[path] = saved;
  }
});

test('one network gets 60 phone sign-ins an hour, then PHONE_RATE_LIMITED', async () => {
  const mini = express();
  mini.post('/phone', buildPhoneLimiter({ skip: () => false, limit: 2 }), (_req, res) => res.status(401).json({}));
  mini.use(errorHandler);
  const server = mini.listen(0, '127.0.0.1');
  await new Promise((done) => server.once('listening', done));
  try {
    const url = `http://127.0.0.1:${server.address().port}/phone`;
    const statuses = [];
    for (let i = 0; i < 3; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const res = await fetch(url, { method: 'POST' });
      statuses.push(res.status);
      // eslint-disable-next-line no-await-in-loop
      if (res.status === 429) assert.equal((await res.json()).code, 'PHONE_RATE_LIMITED');
    }
    // Failed attempts count too.
    assert.deepEqual(statuses, [401, 401, 429]);
  } finally {
    await new Promise((done) => server.close(done));
  }
});

// --- Through the API ---------------------------------------------------------

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_phone';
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
    console.log(`phone login database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
  }
  server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  server?.close();
  withoutKey();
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
    authService.resetPhoneAttempts();
    firebaseAuth.outside.verifyIdToken = genuine;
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

withDb('a new number gets an account with no email, and Complete Profile asks for a name', async () => {
  const res = await call('POST', '/auth/phone', { body: { idToken: 'tok:+919811100001' } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.success, true);
  const { user, token } = res.data;
  assert.ok(token);
  assert.equal(user.email, null);
  assert.equal(user.verifiedPhone, '+919811100001');
  assert.equal(user.phone, '+919811100001');
  // Its owner sees an empty name; the stand-in is what others see.
  assert.equal(user.name, '');
  assert.equal((await User.findById(user._id).lean()).name, authService.PHONE_STAND_IN_NAME);
  assert.equal(user.needsName, true);
  assert.equal(user.profileComplete, false);
  assert.equal(user.password, undefined);

  // The token is a normal session.
  const me = await call('GET', '/auth/me', { token });
  assert.equal(me.status, 200);
  assert.equal(me.data.user._id, user._id);

  // Complete Profile: name and username saved, the stand-in is gone.
  const done = await call('PATCH', '/auth/me', {
    token,
    body: { name: 'Kabir Mehta', username: 'kabir.m', phone: '98111 00001' },
  });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.data.user.needsName, false);
  assert.equal(done.data.user.profileComplete, true);
  assert.equal(done.data.user.phone, '+919811100001');
});

withDb('the same number again opens the same account; a second number makes a second account', async () => {
  const first = await call('POST', '/auth/phone', { body: { idToken: 'tok:+919811100002' } });
  const again = await call('POST', '/auth/phone', { body: { idToken: 'tok:+919811100002' } });
  assert.equal(again.status, 200);
  assert.equal(again.data.user._id, first.data.user._id);

  // Two accounts with no email can exist side by side (the email index).
  const other = await call('POST', '/auth/phone', { body: { idToken: 'tok:+14155550100', name: 'Sam Lee' } });
  assert.equal(other.status, 200, JSON.stringify(other.body));
  assert.notEqual(other.data.user._id, first.data.user._id);
  assert.equal(other.data.user.name, 'Sam Lee');
  assert.equal(other.data.user.needsName, false);
  assert.equal(await User.countDocuments({ verifiedPhone: '+919811100002' }), 1);
});

withDb('a fake or expired token is 401 and makes no account; the number never comes from the request', async () => {
  const before = await User.countDocuments();
  const fake = await call('POST', '/auth/phone', { body: { idToken: 'forged', phone: '+919811100003' } });
  assert.equal(fake.status, 401);
  assert.equal(fake.body.code, 'PHONE_TOKEN_INVALID');

  firebaseAuth.outside.verifyIdToken = async () => {
    throw fakeError('auth/id-token-expired');
  };
  const expired = await call('POST', '/auth/phone', { body: { idToken: 'tok:+919811100003' } });
  assert.equal(expired.status, 401);
  assert.equal(await User.countDocuments(), before);

  // A genuine token for one number, with another number alongside: the token wins.
  firebaseAuth.outside.verifyIdToken = genuine;
  const sneaky = await call('POST', '/auth/phone', { body: { idToken: 'tok:+919811100004', phone: '+919811100099' } });
  assert.equal(sneaky.status, 200);
  assert.equal(sneaky.data.user.verifiedPhone, '+919811100004');
  assert.equal(await User.exists({ verifiedPhone: '+919811100099' }), null);
  assert.equal(await User.exists({ phone: '+919811100099' }), null);
});

withDb('no Firebase key on the server: 503 PHONE_LOGIN_NOT_CONFIGURED', async () => {
  withoutKey();
  const res = await call('POST', '/auth/phone', { body: { idToken: 'tok:+919811100005' } });
  assert.equal(res.status, 503);
  assert.equal(res.body.code, 'PHONE_LOGIN_NOT_CONFIGURED');
});

withDb('a blocked account gets ACCOUNT_SUSPENDED', async () => {
  const made = await call('POST', '/auth/phone', { body: { idToken: 'tok:+919811100006' } });
  await User.updateOne({ _id: made.data.user._id }, { $set: { isActive: false } });
  const res = await call('POST', '/auth/phone', { body: { idToken: 'tok:+919811100006' } });
  assert.equal(res.status, 403);
  assert.equal(res.body.code, 'ACCOUNT_SUSPENDED');
});

withDb('a number only typed in a profile is never matched: it gets its own account', async () => {
  const typed = await User.create({
    name: 'Old User',
    email: 'old.user@example.com',
    password: 'password123',
    phone: '+919811100007',
  });
  const res = await call('POST', '/auth/phone', { body: { idToken: 'tok:+919811100007' } });
  assert.equal(res.status, 200);
  assert.notEqual(res.data.user._id, String(typed._id));
});

withDb('an existing account confirms its number, then signs in with it; a taken number is PHONE_IN_USE', async () => {
  const riya = await User.create({ name: 'Riya', email: 'riya.phone@example.com', password: 'password123' });
  const linked = await call('POST', '/auth/phone/link', { as: riya, body: { idToken: 'tok:+919811100008' } });
  assert.equal(linked.status, 200, JSON.stringify(linked.body));
  assert.equal(linked.data.user.verifiedPhone, '+919811100008');
  assert.equal(linked.data.user.phone, '+919811100008');
  assert.equal(linked.data.user.email, 'riya.phone@example.com');

  const viaPhone = await call('POST', '/auth/phone', { body: { idToken: 'tok:+919811100008' } });
  assert.equal(viaPhone.data.user._id, String(riya._id));

  const aman = await User.create({ name: 'Aman', email: 'aman.phone@example.com', password: 'password123' });
  const taken = await call('POST', '/auth/phone/link', { as: aman, body: { idToken: 'tok:+919811100008' } });
  assert.equal(taken.status, 409);
  assert.equal(taken.body.code, 'PHONE_IN_USE');

  // Signed out: no linking.
  const anonymous = await call('POST', '/auth/phone/link', { body: { idToken: 'tok:+919811100009' } });
  assert.equal(anonymous.status, 401);

  // Editing the profile number later does not change the sign-in number.
  await call('PATCH', '/auth/me', { as: riya, body: { phone: '9811100010' } });
  const after = await User.findById(riya._id).lean();
  assert.equal(after.phone, '+919811100010');
  assert.equal(after.verifiedPhone, '+919811100008');
});

withDb('one confirmed number signs in at most 10 times an hour', async () => {
  for (let i = 0; i < authService.PHONE_MAX_PER_HOUR; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await authService.loginWithPhone({ idToken: 'tok:+919811100011' });
  }
  await assert.rejects(authService.loginWithPhone({ idToken: 'tok:+919811100011' }), (err) => {
    assert.equal(err.statusCode, 429);
    assert.equal(err.code, 'PHONE_RATE_LIMITED');
    return true;
  });
  // Another number is not affected.
  await authService.loginWithPhone({ idToken: 'tok:+919811100012' });
});

withDb('start-up migration: the old email index is replaced once, and old profile numbers get +91', async () => {
  const collection = mongoose.connection.db.collection('migration_users');
  await collection.createIndex({ email: 1 }, { unique: true, name: 'email_1' });
  assert.equal(await migration.fixEmailIndex(collection), 'replaced');
  assert.equal(await migration.fixEmailIndex(collection), 'ok');
  // Two accounts without an email now fit; two with the same email still don't.
  await collection.insertMany([{ name: 'a' }, { name: 'b' }]);
  await collection.insertOne({ email: 'x@example.com' });
  await assert.rejects(collection.insertOne({ email: 'x@example.com' }), (err) => err.code === 11000);

  const people = await User.insertMany([
    { name: 'P1', email: 'p1@example.com', password: 'password123', phone: '98765 43210' },
    { name: 'P2', email: 'p2@example.com', password: 'password123', phone: '098765-43211' },
    { name: 'P3', email: 'p3@example.com', password: 'password123', phone: '+1 415 555 0101' },
    { name: 'P4', email: 'p4@example.com', password: 'password123', phone: '5551234' },
    { name: 'P5', email: 'p5@example.com', password: 'password123', phone: '+91 98765 43212' },
  ]);
  const result = await migration.normalizeStoredPhones();
  assert.equal(result.changed, 4);
  const phones = await User.find({ _id: { $in: people.map((p) => p._id) } }).sort({ name: 1 }).lean();
  assert.deepEqual(
    phones.map((p) => p.phone),
    // Spaces go, an Indian number gets +91, one that can't be placed is left alone.
    ['+919876543210', '+919876543211', '+14155550101', '5551234', '+919876543212']
  );
  // Running again changes nothing.
  assert.equal((await migration.normalizeStoredPhones()).changed, 0);
});
