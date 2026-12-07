require('../testkit/safeEnv');

/**
 * iPhone calls that ring like a phone call: the Apple push sender, the VoIP
 * tokens the app hands over, and which phones get their ring through Apple and
 * which through Expo. Nothing here reaches Apple, Expo or a database: Apple's
 * side is apns.client's `outside.request`, replaced in every test that sends,
 * and the models are mocked.
 *
 * What matters most, and is easy to get wrong without anyone noticing until a
 * phone stays quiet: Android phones are rung exactly as before; an iPhone with
 * a VoIP token gets its ring once (through Apple, not also through Expo), or
 * through Expo after all when Apple could not be asked; and "stop ringing"
 * only goes through Apple while a phone could still be ringing, because every
 * VoIP push makes an iPhone show a call.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);
const app = require('../src/app');
const User = require('../src/models/User');
const Group = require('../src/models/Group');
const apns = require('../src/services/apns.client');
const voipPush = require('../src/services/voipPush.service');
const pushService = require('../src/services/push.service');
const callRing = require('../src/services/callRing.service');
const realtime = require('../src/realtime/socket');
const testers = require('../src/integrations/testers');
const { BY_KEY } = require('../src/integrations/definitions');

const ASHA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const BEN = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const CARA = 'cccccccccccccccccccccccc';
const NOW = 1_800_000_000_000;

const BEN_VOIP = 'b'.repeat(64);
const BEN_EXPO = 'ExponentPushToken[ben-iphone]';
const CARA_EXPO = 'ExponentPushToken[cara-android]';

// A throwaway Apple-style key (EC P-256, PKCS#8), made for these tests only.
const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const KEY_PEM = privateKey.export({ type: 'pkcs8', format: 'pem' });
const KEY_BODY = KEY_PEM.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');

const APPLE = { keyId: 'KEY1234567', teamId: 'TEAM123456', privateKey: KEY_PEM, bundleId: 'com.daizo.app', environment: 'production' };

// Sets the server's Apple push values for one test (the panel has none in tests).
const withApple = (t, values = APPLE) => {
  const before = { ...env.apns };
  Object.assign(env.apns, values);
  t.after(() => Object.assign(env.apns, before));
};

// Plays Apple: `answer(host, headers, body)` returns { status, body }.
const fakeApple = (t, answer = () => ({ status: 200, body: '' })) => {
  const asked = [];
  t.mock.method(apns.outside, 'request', async (host, headers, body) => {
    asked.push({ host, headers, body: JSON.parse(body) });
    const reply = await answer(host, headers, body);
    if (reply instanceof Error) throw reply;
    return { status: reply.status, body: reply.reason ? JSON.stringify({ reason: reply.reason }) : '' };
  });
  return asked;
};

// ---- The Apple push key --------------------------------------------------------

test('the key is read however it was pasted: the file, the file on one line, the key alone', () => {
  const oneLine = KEY_PEM.replace(/\n/g, '');
  for (const raw of [KEY_PEM, oneLine, KEY_BODY, KEY_PEM.replace(/\n/g, '\r\n')]) {
    const cfg = apns.configFrom({ ...APPLE, privateKey: raw });
    assert.ok(cfg, 'read');
    assert.equal(cfg.environment, 'production');
  }
});

test('anything that is not an Apple push key, or a set with something missing, sends nothing', () => {
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  const p384 = crypto.generateKeyPairSync('ec', { namedCurve: 'secp384r1' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  assert.equal(apns.configFrom({ ...APPLE, privateKey: rsa }), null);
  assert.equal(apns.configFrom({ ...APPLE, privateKey: p384 }), null);
  assert.equal(apns.configFrom({ ...APPLE, privateKey: 'not a key at all' }), null);
  for (const missing of ['keyId', 'teamId', 'privateKey', 'bundleId']) {
    assert.equal(apns.configFrom({ ...APPLE, [missing]: '' }), null, missing);
  }
  // Tests run with no key at all.
  assert.equal(apns.isConfigured(), false);
});

test('the note Apple asks for is an ES256 JWT from the key, the Key ID and the Team ID, reused for a while', () => {
  const cfg = apns.configFrom(APPLE);
  const token = apns.providerToken(cfg, NOW);
  const verified = jwt.verify(token, publicKey.export({ type: 'spki', format: 'pem' }), {
    algorithms: ['ES256'],
    complete: true,
    clockTimestamp: NOW / 1000,
  });
  assert.deepEqual(verified.header, { alg: 'ES256', kid: 'KEY1234567' });
  assert.deepEqual(verified.payload, { iss: 'TEAM123456', iat: NOW / 1000 });

  // Apple refuses one renewed more often than every 20 minutes, and one older than an hour.
  assert.equal(apns.providerToken(cfg, NOW + 30 * 60 * 1000), token);
  assert.notEqual(apns.providerToken(cfg, NOW + 51 * 60 * 1000), token);
});

test('a VoIP push goes to the .voip topic, urgent, and is not delivered after it expires', async (t) => {
  const asked = fakeApple(t);
  const cfg = apns.configFrom(APPLE);
  const answer = await apns.send({ token: BEN_VOIP, payload: { type: 'call' }, expiresAt: NOW + 45000 }, cfg);

  assert.deepEqual(answer, { ok: true, status: 200, reason: null, environment: 'production' });
  assert.equal(asked.length, 1);
  const { host, headers, body } = asked[0];
  assert.equal(host, 'https://api.push.apple.com');
  assert.equal(headers[':path'], `/3/device/${BEN_VOIP}`);
  assert.equal(headers['apns-topic'], 'com.daizo.app.voip');
  assert.equal(headers['apns-push-type'], 'voip');
  assert.equal(headers['apns-priority'], '10');
  assert.equal(headers['apns-expiration'], String((NOW + 45000) / 1000));
  assert.match(headers.authorization, /^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  assert.deepEqual(body, { type: 'call' });

  await apns.send({ token: BEN_VOIP, payload: {}, environment: 'sandbox' }, cfg);
  assert.equal(asked[1].host, 'https://api.sandbox.push.apple.com');
});

test("Apple's refusals and silences come back as reasons, never as errors", async (t) => {
  const cfg = apns.configFrom(APPLE);
  const replies = [{ status: 410, reason: 'Unregistered' }, new Error('timeout'), new Error('connect ECONNREFUSED')];
  fakeApple(t, () => replies.shift());

  assert.equal((await apns.send({ token: BEN_VOIP, payload: {} }, cfg)).reason, 'Unregistered');
  assert.equal((await apns.send({ token: BEN_VOIP, payload: {} }, cfg)).reason, 'Timeout');
  assert.equal((await apns.send({ token: BEN_VOIP, payload: {} }, cfg)).reason, 'Unreachable');
  assert.equal((await apns.send({ token: BEN_VOIP, payload: {} }, null)).reason, 'NotConfigured');
});

test('an expired note is made again once, not over and over', async (t) => {
  const cfg = apns.configFrom(APPLE);
  const asked = fakeApple(t, () => ({ status: 403, reason: 'ExpiredProviderToken' }));
  const answer = await apns.send({ token: BEN_VOIP, payload: {} }, cfg);
  assert.equal(answer.ok, false);
  assert.equal(asked.length, 2);
});

test('nothing reaches Apple from a test that forgot to stand in for it', () => {
  assert.throws(() => apns.outside.request('https://api.push.apple.com', {}, '{}'), /No outside calls in tests/);
});

// ---- The admin panel's Apple push entry ----------------------------------------

test('the panel keeps the key in one form, however it was pasted', () => {
  const field = BY_KEY.apns.fields.find((f) => f.key === 'privateKey');
  assert.equal(field.type, 'secret');
  const pastedOnOneLine = KEY_PEM.replace(/\n/g, '').trim();
  assert.ok(field.pattern.test(pastedOnOneLine));
  assert.equal(field.normalize(pastedOnOneLine), KEY_BODY);
  assert.ok(!field.pattern.test('sk-something-else'));

  const environment = BY_KEY.apns.fields.find((f) => f.key === 'environment');
  assert.ok(environment.pattern.test('sandbox') && environment.pattern.test('production'));
  assert.ok(!environment.pattern.test('development'));
});

test('saving a key asks Apple first, and says plainly what it refused', async (t) => {
  const replies = [{ status: 400, reason: 'BadDeviceToken' }, { status: 403, reason: 'InvalidProviderToken' }, new Error('timeout')];
  const asked = fakeApple(t, () => replies.shift());

  const accepted = await testers.apns({ ...APPLE, privateKey: KEY_BODY });
  assert.equal(accepted.ok, true);
  // A phone that does not exist: nobody is rung by the check.
  assert.equal(asked[0].headers[':path'], `/3/device/${'0'.repeat(64)}`);

  const refused = await testers.apns(APPLE);
  assert.equal(refused.ok, false);
  assert.match(refused.message, /Key ID and the Team ID/);

  assert.match((await testers.apns(APPLE)).message, /could not be reached/);
  assert.match((await testers.apns({ ...APPLE, privateKey: 'nope' })).message, /not an Apple push key/);
  assert.equal(asked.length, 3);
});

// ---- VoIP tokens ---------------------------------------------------------------

test('a VoIP token belongs to the account signed in on that iPhone, one entry per phone', async (t) => {
  const writes = [];
  t.mock.method(User, 'updateMany', async (filter, update) => writes.push({ many: true, filter, update }));
  t.mock.method(User, 'updateOne', async (filter, update) => writes.push({ many: false, filter, update }));

  await voipPush.registerToken(BEN, { token: BEN_VOIP.toUpperCase(), pushToken: BEN_EXPO });

  assert.deepEqual(writes, [
    // Off every account that had it (someone else signed in on this phone before).
    { many: true, filter: { 'voipTokens.token': BEN_VOIP }, update: { $pull: { voipTokens: { token: BEN_VOIP } } } },
    // An older token from the same phone.
    { many: true, filter: { 'voipTokens.pushToken': BEN_EXPO }, update: { $pull: { voipTokens: { pushToken: BEN_EXPO } } } },
    {
      many: false,
      filter: { _id: BEN },
      update: {
        $push: {
          voipTokens: { $each: [{ token: BEN_VOIP, pushToken: BEN_EXPO }], $slice: -voipPush.MAX_TOKENS_PER_USER },
        },
      },
    },
  ]);
});

test('signing out of a phone takes its VoIP token with its Expo token', async (t) => {
  const writes = [];
  t.mock.method(User, 'updateOne', async (filter, update) => writes.push(update));
  t.mock.method(require('../src/models/Reminder'), 'updateMany', async () => {});
  await pushService.removeToken(BEN, BEN_EXPO);
  assert.deepEqual(writes, [
    { $pull: { pushTokens: BEN_EXPO, chatStackTokens: BEN_EXPO, voipTokens: { pushToken: BEN_EXPO } } },
  ]);
});

test('without an Apple push key no phone is looked up for VoIP, so everyone is rung as before', async (t) => {
  t.mock.method(User, 'find', () => {
    throw new Error('must not be asked');
  });
  assert.deepEqual(await voipPush.devicesOf([BEN]), []);
});

// User.find({ _id: { $in } }).select(...).lean(), answered from `users`.
const usersAre = (t, users) =>
  t.mock.method(User, 'find', (filter) => ({
    select: () => ({
      lean: async () => users.filter((user) => filter._id.$in.map(String).includes(String(user._id))),
    }),
  }));

test('with a key, the iPhones of the people asked for are found, with their Expo tokens', async (t) => {
  withApple(t);
  usersAre(t, [{ _id: BEN, voipTokens: [{ token: BEN_VOIP, pushToken: BEN_EXPO }, { token: 'not-hex' }] }]);
  assert.deepEqual(await voipPush.devicesOf([BEN]), [
    { userId: BEN, token: BEN_VOIP, pushToken: BEN_EXPO, environment: null },
  ]);
});

const benIphone = { userId: BEN, token: BEN_VOIP, pushToken: BEN_EXPO, environment: null };

test('a token Apple has dropped is dropped here too, and that phone is rung through Expo instead', async (t) => {
  withApple(t);
  fakeApple(t, () => ({ status: 410, reason: 'Unregistered' }));
  const removed = [];
  t.mock.method(User, 'updateMany', async (filter, update) => removed.push(update));

  const result = await voipPush.sendCall([benIphone], { type: 'call' }, { expiresAt: NOW });
  assert.deepEqual(result, { sent: [], failed: [benIphone] });
  assert.deepEqual(removed, [{ $pull: { voipTokens: { token: { $in: [BEN_VOIP] } } } }]);
});

test('a token from a build run from Xcode is found in the sandbox, and remembered there', async (t) => {
  withApple(t);
  const asked = fakeApple(t, (host) =>
    host.includes('sandbox') ? { status: 200 } : { status: 400, reason: 'BadDeviceToken' }
  );
  const writes = [];
  t.mock.method(User, 'updateMany', async (filter, update, options) => writes.push({ filter, update, options }));

  const result = await voipPush.sendCall([benIphone], { type: 'call' }, { expiresAt: NOW });
  assert.deepEqual(result.sent, [benIphone]);
  assert.deepEqual(asked.map((a) => a.host), ['https://api.push.apple.com', 'https://api.sandbox.push.apple.com']);
  assert.deepEqual(writes, [
    {
      filter: { 'voipTokens.token': BEN_VOIP },
      update: { $set: { 'voipTokens.$[entry].environment': 'sandbox' } },
      options: { arrayFilters: [{ 'entry.token': BEN_VOIP }] },
    },
  ]);

  // Known to be a sandbox token: asked there straight away.
  await voipPush.sendCall([{ ...benIphone, environment: 'sandbox' }], { type: 'call' }, { expiresAt: NOW });
  assert.equal(asked[2].host, 'https://api.sandbox.push.apple.com');
  assert.equal(asked.length, 3);
});

test('a key Apple refuses drops no tokens: it is the set-up that is wrong, not the phones', async (t) => {
  withApple(t);
  fakeApple(t, () => ({ status: 403, reason: 'InvalidProviderToken' }));
  t.mock.method(User, 'updateMany', async () => {
    throw new Error('must not drop tokens');
  });
  t.mock.method(console, 'error', () => {});
  const result = await voipPush.sendCall([benIphone], { type: 'call' }, { expiresAt: NOW });
  assert.deepEqual(result, { sent: [], failed: [benIphone] });
});

// ---- Which phones are rung which way -------------------------------------------

// Ben has an iPhone with a VoIP token, Cara an Android phone.
const ringRig = (t, { apple = () => ({ status: 200 }) } = {}) => {
  withApple(t);
  usersAre(t, [{ _id: BEN, voipTokens: [{ token: BEN_VOIP, pushToken: BEN_EXPO }] }]);
  const sent = { expo: [], expoTokens: [], apple: fakeApple(t, apple), events: [] };
  t.mock.method(pushService, 'sendToUsers', async (to, message, options) => {
    sent.expo.push({ to: to.map(String), data: message.data, options });
  });
  t.mock.method(pushService, 'sendToTokens', async (tokens, message, options) => {
    sent.expoTokens.push({ tokens, data: message.data, options });
  });
  t.mock.method(realtime, 'emitToUser', (userId, event) => sent.events.push({ to: String(userId), event }));
  t.mock.method(User, 'updateMany', async () => {});
  return sent;
};

const trip = (fields = {}) => new Group({ name: 'Tokyo Trip', createdBy: ASHA, members: [ASHA, BEN, CARA], ...fields });
const asha = () => new User({ _id: ASHA, name: 'Asha', email: 'asha@example.test' });

test('an iPhone with a VoIP token is rung through Apple, and not through Expo as well', async (t) => {
  const sent = ringRig(t);
  const group = trip();
  const rung = await callRing.ring({ group, caller: asha(), video: true, now: NOW });

  // Everybody's Expo push as before, minus the iPhone's.
  assert.deepEqual(sent.expo, [
    {
      to: [BEN, CARA],
      data: rung.data,
      options: { silent: true, ttl: callRing.RING_SECONDS, skipTokens: [BEN_EXPO] },
    },
  ]);
  // The iPhone gets the same data, as a VoIP push that Apple drops once the
  // phone would have stopped ringing.
  assert.equal(sent.apple.length, 1);
  assert.deepEqual(sent.apple[0].body, rung.data);
  assert.equal(sent.apple[0].headers[':path'], `/3/device/${BEN_VOIP}`);
  assert.equal(sent.apple[0].headers['apns-expiration'], String((NOW + callRing.RING_SECONDS * 1000) / 1000));
  assert.deepEqual(sent.expoTokens, []);
  // The socket is untouched.
  assert.deepEqual(sent.events.map((e) => e.to), [BEN, CARA]);
});

test('an iPhone Apple could not be asked about is rung through Expo after all', async (t) => {
  const sent = ringRig(t, { apple: () => new Error('timeout') });
  t.mock.method(console, 'error', () => {});
  const rung = await callRing.ring({ group: trip(), caller: asha(), video: false, now: NOW });
  assert.deepEqual(sent.expoTokens, [
    { tokens: [BEN_EXPO], data: rung.data, options: { silent: true, ttl: callRing.RING_SECONDS } },
  ]);
});

test('"stop ringing" goes through Apple only to iPhones that could still be ringing', async (t) => {
  const sent = ringRig(t);
  const group = trip();
  await callRing.ring({ group, caller: asha(), video: true, now: NOW });
  await callRing.end({ group, by: asha(), now: NOW + 20 * 1000 });

  assert.equal(sent.apple.length, 2);
  assert.equal(sent.apple[1].body.action, 'end');
  // Android phones hear of it exactly as before.
  assert.deepEqual(sent.expo[1].to, [BEN, CARA]);
  assert.deepEqual(sent.expo[1].options.skipTokens, [BEN_EXPO]);
});

test('a call that ends after the phones stopped ringing sends no VoIP push: it would show a call', async (t) => {
  const sent = ringRig(t);
  const group = trip();
  await callRing.ring({ group, caller: asha(), video: true, now: NOW });
  await callRing.end({ group, by: asha(), now: NOW + callRing.STILL_RINGING_MS + 1 });
  assert.equal(sent.apple.length, 1);
  assert.equal(sent.expo[1].data.action, 'end');
});

test('a muted group: the iPhone was not rung, so it is not told to stop either', async (t) => {
  const sent = ringRig(t);
  const group = trip({ mutedBy: [BEN] });
  await callRing.ring({ group, caller: asha(), video: true, now: NOW });
  await callRing.end({ group, by: asha(), now: NOW + 5000 });
  assert.equal(sent.apple.length, 0);
});

test('an end with no ring known on this server (a restart in between) sends no VoIP push', async (t) => {
  const sent = ringRig(t);
  await callRing.end({ group: trip(), by: asha(), now: NOW });
  assert.equal(sent.apple.length, 0);
  assert.equal(sent.expo.length, 1);
});

// ---- The app's endpoints -------------------------------------------------------

const serve = async (t) => {
  t.mock.method(User, 'findById', async () => ({ _id: BEN, name: 'Ben', email: 'ben@example.test', isActive: true, role: 'user' }));
  const registered = [];
  const removed = [];
  t.mock.method(voipPush, 'registerToken', async (userId, body) => registered.push({ userId: String(userId), body }));
  t.mock.method(voipPush, 'removeToken', async (userId, token) => removed.push({ userId: String(userId), token }));
  const token = jwt.sign({ sub: BEN }, env.jwtSecret, { expiresIn: '5m' });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((done) => server.once('listening', done));
  t.after(() => server.close());
  const call = async (method, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/notifications/voip-token`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.status;
  };
  return { call, registered, removed };
};

test('the app registers and removes its VoIP token; anything else is refused', async (t) => {
  const { call, registered, removed } = await serve(t);

  assert.equal(await call('POST', { token: BEN_VOIP, pushToken: BEN_EXPO }), 200);
  assert.equal(await call('POST', { token: BEN_VOIP }), 200);
  assert.deepEqual(registered, [
    { userId: BEN, body: { token: BEN_VOIP, pushToken: BEN_EXPO } },
    { userId: BEN, body: { token: BEN_VOIP, pushToken: undefined } },
  ]);

  assert.equal(await call('POST', { token: 'not-a-token' }), 400);
  assert.equal(await call('POST', { token: BEN_VOIP, pushToken: 'not-an-expo-token' }), 400);
  assert.equal(await call('POST', {}), 400);
  assert.equal(registered.length, 2);

  assert.equal(await call('DELETE', { token: BEN_VOIP }), 200);
  assert.deepEqual(removed, [{ userId: BEN, token: BEN_VOIP }]);
});

// ---- Expo ------------------------------------------------------------------------

test('Expo leaves out the phones it is told to, and sends only to tokens still signed in', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ data: JSON.parse(options.body).map(() => ({ status: 'error', details: {} })) }) };
  });
  t.mock.method(console, 'error', () => {});
  t.mock.method(User, 'find', () => ({ select: () => ({ lean: async () => [{ pushTokens: [BEN_EXPO, CARA_EXPO] }] }) }));

  await pushService.sendToUsers([BEN, CARA], { data: { type: 'call' } }, { silent: true, skipTokens: [BEN_EXPO] });
  assert.deepEqual(requests[0].map((m) => m.to), [CARA_EXPO]);

  await pushService.sendToTokens([BEN_EXPO, 'ExponentPushToken[signed-out]'], { data: { type: 'call' } }, { silent: true });
  assert.deepEqual(requests[1].map((m) => m.to), [BEN_EXPO]);
});
