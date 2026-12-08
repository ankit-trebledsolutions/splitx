require('../testkit/safeEnv');

/**
 * Phone sign-in with SMS codes from MSG91 (Dec 2026): POST /auth/phone/send-code,
 * then POST /auth/phone (or /auth/phone/link) with { phone, code }.
 *
 * MSG91 is never reached: msg91.outside.call is replaced by a fake that keeps
 * the last code "texted" to each number, the way MSG91 does. The database
 * tests use a local MongoDB in their own database and are skipped without one.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);

const msg91 = require('../src/services/msg91.service');
const testers = require('../src/integrations/testers');
const app = require('../src/app');
const User = require('../src/models/User');

// --- A fake MSG91 --------------------------------------------------------------

const texted = new Map(); // "919876543210" -> code
const calls = [];
let down = false;
msg91.outside.call = async (url, { method, authKey }) => {
  calls.push({ url, method, authKey });
  if (down) throw new Error('connect ETIMEDOUT');
  if (authKey !== 'goodauthkey0123456789') return { status: 401, body: { type: 'error', message: 'Invalid authkey' } };
  const query = new URL(url).searchParams;
  const mobile = query.get('mobile');
  if (method === 'POST') {
    const length = Number(query.get('otp_length'));
    texted.set(mobile, '1234567890'.slice(0, length));
    return { status: 200, body: { type: 'success', request_id: '34676b6d426b303131363537' } };
  }
  const otp = query.get('otp');
  if (otp === '000000') return { status: 200, body: { type: 'error', message: 'OTP expired' } };
  if (texted.get(mobile) === otp) {
    texted.delete(mobile);
    return { status: 200, body: { type: 'success', message: 'OTP verified success' } };
  }
  return { status: 200, body: { type: 'error', message: 'OTP not match' } };
};

const withConfig = (extra = {}) => {
  Object.assign(env.msg91, {
    authKey: 'goodauthkey0123456789',
    templateId: '64f0c0ffee0123456789abcd',
    otpLength: 6,
    otpExpiry: 10,
    countries: '91',
    testNumbers: '+91 99999 99999=424242',
    ...extra,
  });
};
const withoutConfig = () => {
  env.msg91.authKey = '';
  env.msg91.templateId = '';
  env.msg91.testNumbers = '';
};
const fresh = () => {
  msg91._state.clear();
  calls.length = 0;
  down = false;
};
test.after(withoutConfig);

// --- Rules (no database) -------------------------------------------------------

test('test numbers are read from "number=code, ..." in the stored form', () => {
  const numbers = msg91.testNumbersOf(' 99999 99999 = 424242, +1 555 555 0100=123456, broken, 12=1');
  assert.deepEqual([...numbers], [
    ['+919999999999', '424242'],
    ['+15555550100', '123456'],
  ]);
});

test('a code goes to MSG91 with the template, length and expiry, the key in a header', async () => {
  withConfig();
  fresh();
  const sent = await msg91.sendCode('98765 43210');
  assert.deepEqual(sent, { phone: '+919876543210', length: 6, expiresIn: 600, retryAfter: 30, resendAfter: 30 });
  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(url.origin + url.pathname, 'https://control.msg91.com/api/v5/otp');
  assert.equal(url.searchParams.get('mobile'), '919876543210');
  assert.equal(url.searchParams.get('template_id'), '64f0c0ffee0123456789abcd');
  assert.equal(url.searchParams.get('otp_length'), '6');
  assert.equal(url.searchParams.get('otp_expiry'), '10');
  assert.equal(url.searchParams.has('authkey'), false, 'the key never goes in the address');
  assert.equal(calls[0].authKey, 'goodauthkey0123456789');
  assert.equal(await msg91.checkCode('+919876543210', '123456'), '+919876543210');
});

test('the brakes: 30 seconds between codes, 5 an hour, 5 wrong tries per code', async () => {
  withConfig();
  fresh();
  const start = Date.now();
  await msg91.sendCode('9876543210', start);
  await assert.rejects(msg91.sendCode('9876543210', start + 10_000), (err) => {
    assert.equal(err.code, 'OTP_COOLDOWN');
    assert.equal(err.data.retryAfter, 20);
    return true;
  });
  for (let i = 1; i < 5; i += 1) await msg91.sendCode('9876543210', start + i * 31_000);
  await assert.rejects(msg91.sendCode('9876543210', start + 5 * 31_000), { code: 'PHONE_RATE_LIMITED' });
  await msg91.sendCode('9876543210', start + 61 * 60_000);

  for (let i = 0; i < 5; i += 1) {
    await assert.rejects(msg91.checkCode('9876543210', '999999'), { code: 'OTP_WRONG' });
  }
  // Even the right code is refused now: a new one must be asked for.
  await assert.rejects(msg91.checkCode('9876543210', '123456'), { code: 'OTP_TOO_MANY' });
});

test('wrong country, bad number, MSG91 down, wrong key and an expired code each say so', async () => {
  withConfig();
  fresh();
  await assert.rejects(msg91.sendCode('+1 415 555 0100'), { code: 'PHONE_COUNTRY_NOT_ALLOWED' });
  await assert.rejects(msg91.sendCode('12345'), { code: 'PHONE_INVALID' });
  await assert.rejects(msg91.checkCode('9876543210', '000000'), { code: 'OTP_EXPIRED' });
  down = true;
  await assert.rejects(msg91.sendCode('9876500001'), { code: 'SMS_UNAVAILABLE' });
  await assert.rejects(msg91.checkCode('9876500001', '123456'), { code: 'SMS_UNAVAILABLE' });
  down = false;
  withConfig({ authKey: 'wrongauthkey0123456789' });
  await assert.rejects(msg91.sendCode('9876500002'), { code: 'SMS_NOT_SENT' });
  withoutConfig();
  await assert.rejects(msg91.sendCode('9876500003'), { code: 'PHONE_LOGIN_NOT_CONFIGURED' });
});

test('a test number gets no SMS and takes only its fixed code', async () => {
  withConfig();
  fresh();
  const sent = await msg91.sendCode('+919999999999');
  assert.equal(sent.length, 6);
  assert.equal(calls.length, 0);
  await assert.rejects(msg91.checkCode('+919999999999', '123456'), { code: 'OTP_WRONG' });
  assert.equal(await msg91.checkCode('+919999999999', '424242'), '+919999999999');
  assert.equal(calls.length, 0);
});

test('the panel check reads the settings back without sending an SMS', async () => {
  fresh();
  const good = await testers.msg91({ authKey: 'goodauthkey0123456789', templateId: 'abc123', countries: '91, 1', testNumbers: '+919999999999=424242' });
  assert.equal(good.ok, true);
  assert.match(good.message, /\+91, \+1, with 1 test number/);
  assert.equal((await testers.msg91({ templateId: 'abc123' })).ok, false);
  assert.equal((await testers.msg91({ authKey: 'goodauthkey0123456789' })).ok, false);
  assert.equal(calls.length, 0);
});

// --- Through the API -------------------------------------------------------------

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_msg91';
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
    console.log(`msg91 database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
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
    fresh();
    await run(t);
  });

const post = async (path, body, token) => {
  const res = await fetch(`${base}/api/v1${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

withDb('send-code then the code makes an account once; the same number signs in to it again', async () => {
  const sent = await post('/auth/phone/send-code', { phone: '98765 11111' });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.deepEqual(sent.body.data, { phone: '+919876511111', length: 6, expiresIn: 600, retryAfter: 30, resendAfter: 30 });

  const first = await post('/auth/phone', { phone: '+91 98765 11111', code: '123456', name: 'Asha Rao' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.ok(first.body.data.token);
  assert.equal(first.body.data.user.name, 'Asha Rao');
  const user = await User.findOne({ verifiedPhone: '+919876511111' }).lean();
  assert.ok(user);
  assert.equal(user.email, undefined);

  // The code is used up; a new one signs in to the same account.
  assert.equal((await post('/auth/phone', { phone: '9876511111', code: '123456' })).body.code, 'OTP_WRONG');
  msg91._state.clear();
  await post('/auth/phone/send-code', { phone: '9876511111' });
  const again = await post('/auth/phone', { phone: '9876511111', code: '123456' });
  assert.equal(again.status, 200);
  assert.equal(again.body.data.user._id, String(user._id));
  assert.equal(await User.countDocuments({ verifiedPhone: '+919876511111' }), 1);
});

withDb('a wrong code makes no account; a number with no code or proof is refused', async () => {
  await post('/auth/phone/send-code', { phone: '9876522222' });
  const wrong = await post('/auth/phone', { phone: '9876522222', code: '654321' });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.code, 'OTP_WRONG');
  assert.equal((await post('/auth/phone', { phone: '9876522222' })).status, 400);
  assert.equal((await post('/auth/phone', { phone: '9876522222', code: 'abc' })).status, 400);
  assert.equal(await User.countDocuments({ verifiedPhone: '+919876522222' }), 0);
});

withDb('a signed-in account links a number by code; a number in use is 409', async () => {
  const owner = await User.create({ name: 'Owner', verifiedPhone: '+919876533333', phone: '+919876533333' });
  const me = await User.create({ name: 'Me Here', email: 'mehere@example.com', password: 'password123', emailVerified: true });
  const token = jwt.sign({ sub: String(me._id) }, env.jwtSecret);

  await post('/auth/phone/send-code', { phone: '9876544444' });
  const linked = await post('/auth/phone/link', { phone: '9876544444', code: '123456' }, token);
  assert.equal(linked.status, 200, JSON.stringify(linked.body));
  assert.equal((await User.findById(me._id).lean()).verifiedPhone, '+919876544444');

  await post('/auth/phone/send-code', { phone: '9876533333' });
  const taken = await post('/auth/phone/link', { phone: '9876533333', code: '123456' }, token);
  assert.equal(taken.status, 409);
  assert.equal(taken.body.code, 'PHONE_IN_USE');
  assert.ok(owner);
});

withDb("Rishi's names: /phone/send then /phone/verify; a new number gets an empty name and Complete Profile", async () => {
  const sent = await post('/auth/phone/send', { phone: '+919876566666' });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.data.resendAfter, 30);

  // Asking again at once: 429 with a clear message and the seconds left.
  const soon = await post('/auth/phone/send', { phone: '+919876566666' });
  assert.equal(soon.status, 429);
  assert.equal(soon.body.code, 'OTP_COOLDOWN');
  assert.match(soon.body.message, /Please wait \d+ seconds/);
  assert.ok(soon.body.resendAfter > 0);

  const wrong = await post('/auth/phone/verify', { phone: '+919876566666', code: '999999' });
  assert.equal(wrong.status, 400);
  assert.match(wrong.body.message, /That code is not right/);
  assert.equal((await post('/auth/phone/verify', { phone: '+919876566666' })).status, 400);

  const done = await post('/auth/phone/verify', { phone: '+919876566666', code: '123456' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const { user, token } = done.body.data;
  assert.ok(token);
  assert.equal(user.name, '');
  assert.equal(user.needsName, true);
  assert.equal(user.username, undefined);
  assert.equal(user.profileComplete, false);
  assert.equal(user.verifiedPhone, '+919876566666');
  // Others would see the stand-in; the stored name is never empty.
  assert.equal((await User.findById(user._id).lean()).name, 'Daizo user');

  // GET /auth/me says the same; Complete Profile then fills it in.
  const me = await fetch(`${base}/api/v1/auth/me`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
  assert.equal(me.data.user.name, '');
  const named = await fetch(`${base}/api/v1/auth/me`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ name: 'Neha Shah', username: 'neha.s' }),
  }).then((r) => r.json());
  assert.equal(named.data.user.name, 'Neha Shah');
  assert.equal(named.data.user.needsName, false);
  assert.equal(named.data.user.profileComplete, true);

  // The same number signs in to the same account.
  msg91._state.clear();
  await post('/auth/phone/send', { phone: '+919876566666' });
  const again = await post('/auth/phone/verify', { phone: '+919876566666', code: '123456' });
  assert.equal(again.body.data.user._id, user._id);
  assert.equal(again.body.data.user.name, 'Neha Shah');
});

withDb('not set up: send-code answers 503 PHONE_LOGIN_NOT_CONFIGURED', async () => {
  withoutConfig();
  const res = await post('/auth/phone/send-code', { phone: '9876555555' });
  assert.equal(res.status, 503);
  assert.equal(res.body.code, 'PHONE_LOGIN_NOT_CONFIGURED');
});
