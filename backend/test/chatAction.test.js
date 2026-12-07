require('../testkit/safeEnv');

/**
 * Reply, Mark as read and Mute on a chat message's notification, pressed on a
 * phone whose app is closed: POST /notifications/chat-action with the key the
 * push carried (utils/chatActionToken.js) instead of a session.
 *
 * Needs MongoDB on 127.0.0.1:27017 (skipped otherwise), like accountGone.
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
const Message = require('../src/models/Message');
const Conversation = require('../src/models/Conversation');
const DirectMessage = require('../src/models/DirectMessage');
const pushService = require('../src/services/push.service');
const chatActionToken = require('../src/utils/chatActionToken');

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_chat_action';
let db = false;
let server;
let base;

const press = async (token, body) => {
  const res = await fetch(`${base}/api/v1/notifications/chat-action`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

const get = async (url, token) => {
  const res = await fetch(base + url, { headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status };
};

let n = 0;
const makeUser = (fields = {}) => {
  n += 1;
  return User.create({ name: `Person ${n}`, email: `chat${n}@example.test`, password: 'Passw0rd!x', ...fields });
};

const withDb = (name, run) =>
  test(name, async (t) => {
    if (!db) {
      t.skip('no MongoDB on 127.0.0.1:27017');
      return;
    }
    // Nobody here has a phone; keep any push attempt off the network all the same.
    t.mock.method(pushService, 'sendToEachUser', async () => {});
    await run(t);
  });

const groupOf = async () => {
  const asha = await makeUser({ emailVerified: true });
  const ben = await makeUser({ emailVerified: true });
  const group = await Group.create({ name: 'Goa trip', createdBy: asha._id, admin: asha._id, members: [asha._id, ben._id] });
  return { asha, ben, group };
};

test.before(async () => {
  try {
    await mongoose.connect(DB_URI, { serverSelectionTimeoutMS: 2000 });
    await mongoose.connection.dropDatabase();
    db = true;
  } catch (err) {
    console.log(`chatAction database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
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

withDb('Reply sends the text to the group as that person, and reads the chat', async () => {
  const { asha, ben, group } = await groupOf();
  await Message.create({ group: group._id, sender: asha._id, type: 'text', text: 'Dinner at 8?', readBy: [asha._id] });

  const res = await press(chatActionToken.sign(ben._id, 'chat', group._id), { action: 'reply', text: '  Sounds good  ' });
  assert.equal(res.status, 200);
  const reply = await Message.findById(res.body.data.messageId).lean();
  assert.equal(String(reply.sender), String(ben._id));
  assert.equal(String(reply.group), String(group._id));
  assert.equal(reply.text, 'Sounds good');
  assert.equal(await Message.countDocuments({ group: group._id, readBy: { $ne: ben._id } }), 0);
});

withDb('Mark as read reads the chat and sends nothing', async () => {
  const { asha, ben, group } = await groupOf();
  await Message.create({ group: group._id, sender: asha._id, type: 'text', text: 'Hi', readBy: [asha._id] });

  const res = await press(chatActionToken.sign(ben._id, 'chat', group._id), { action: 'read' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.marked, 1);
  assert.equal(await Message.countDocuments({ group: group._id }), 1);
});

withDb('Mute mutes the group for that person only', async () => {
  const { asha, ben, group } = await groupOf();
  const res = await press(chatActionToken.sign(ben._id, 'chat', group._id), { action: 'mute' });
  assert.equal(res.status, 200);
  const after = await Group.findById(group._id).lean();
  assert.deepEqual(after.mutedBy.map(String), [String(ben._id)]);
  assert.ok(!after.mutedBy.map(String).includes(String(asha._id)));
});

withDb('a reply with no words is refused', async () => {
  const { ben, group } = await groupOf();
  const res = await press(chatActionToken.sign(ben._id, 'chat', group._id), { action: 'reply', text: '   ' });
  assert.equal(res.status, 400);
  const none = await press(chatActionToken.sign(ben._id, 'chat', group._id), { action: 'reply' });
  assert.equal(none.status, 400);
});

withDb('no key, a session, or a password-reset token does not work here', async () => {
  const { ben, group } = await groupOf();
  assert.equal((await press(null, { action: 'read' })).status, 401);
  const session = jwt.sign({ sub: String(ben._id) }, env.jwtSecret, { expiresIn: '1h' });
  assert.equal((await press(session, { action: 'read' })).status, 401);
  const reset = jwt.sign({ sub: String(ben._id), purpose: 'password-reset' }, env.jwtSecret, { expiresIn: '1h' });
  assert.equal((await press(reset, { action: 'read' })).status, 401);
  const expired = jwt.sign(
    { sub: String(ben._id), purpose: 'chat-action', kind: 'chat', target: String(group._id) },
    env.jwtSecret,
    { expiresIn: -10 }
  );
  assert.equal((await press(expired, { action: 'read' })).status, 401);
});

withDb('the key is not a session: the rest of the API refuses it', async () => {
  const { ben, group } = await groupOf();
  const key = chatActionToken.sign(ben._id, 'chat', group._id);
  assert.equal((await get('/api/v1/groups', key)).status, 401);
  assert.equal((await get('/api/v1/auth/me', key)).status, 401);
});

withDb('someone who has left the group can no longer write to it from an old notification', async () => {
  const { asha, ben, group } = await groupOf();
  const key = chatActionToken.sign(ben._id, 'chat', group._id);
  await Group.updateOne({ _id: group._id }, { $set: { members: [asha._id] } });
  const res = await press(key, { action: 'reply', text: 'Still here?' });
  assert.ok(res.status === 403 || res.status === 404, `status ${res.status}`);
  assert.equal(await Message.countDocuments({ group: group._id, sender: ben._id }), 0);
});

withDb('a blocked account, or one whose sessions were reset, is refused', async () => {
  const { ben, group } = await groupOf();
  const key = chatActionToken.sign(ben._id, 'chat', group._id);
  await User.updateOne({ _id: ben._id }, { $set: { isActive: false } });
  const blocked = await press(key, { action: 'reply', text: 'hello' });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.code, 'ACCOUNT_SUSPENDED');

  await User.updateOne({ _id: ben._id }, { $set: { isActive: true, sessionsResetAt: new Date(Date.now() + 5000) } });
  assert.equal((await press(key, { action: 'read' })).status, 401);
});

withDb('a direct chat: Reply sends it, Mark as read is fine, Mute is refused', async () => {
  const asha = await makeUser({ emailVerified: true });
  const ben = await makeUser({ emailVerified: true });
  const conversation = await Conversation.create({
    pairKey: Conversation.pairKeyFor(asha._id, ben._id),
    participants: [asha._id, ben._id],
  });
  const key = chatActionToken.sign(ben._id, 'dm', conversation._id);

  const reply = await press(key, { action: 'reply', text: 'On my way' });
  assert.equal(reply.status, 200);
  const sent = await DirectMessage.findById(reply.body.data.messageId).lean();
  assert.equal(String(sent.sender), String(ben._id));
  assert.equal(sent.text, 'On my way');

  assert.equal((await press(key, { action: 'read' })).status, 200);
  assert.equal((await press(key, { action: 'mute' })).status, 400);

  // A key for someone else's conversation opens nothing.
  const outsider = await makeUser({ emailVerified: true });
  const theirs = chatActionToken.sign(outsider._id, 'dm', conversation._id);
  assert.equal((await press(theirs, { action: 'reply', text: 'hi' })).status, 403);
});

// --- Which phones get chat messages data-only ---------------------------------

const EXPO = (name) => `ExponentPushToken[${name}]`;

test('a phone that stacks chats gets them data-only; every other phone the titled push', async (t) => {
  if (!db) {
    t.skip('no MongoDB on 127.0.0.1:27017');
    return;
  }
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const batch = JSON.parse(init.body);
    sent.push(...batch);
    return { ok: true, json: async () => ({ data: batch.map((_, i) => ({ status: 'ok', id: `ticket-${sent.length}-${i}` })) }) };
  });
  const ben = await makeUser({ emailVerified: true });
  await pushService.registerToken(ben._id, EXPO('new-android'), { stacksChats: true });
  await pushService.registerToken(ben._id, EXPO('old-phone'));

  const content = { title: 'Goa trip', body: 'Asha: hi', data: { type: 'chat', line: 'hi' }, categoryId: 'chat-message' };
  await pushService.sendToEachUser([String(ben._id)], () => content, { stackable: true });
  const byToken = Object.fromEntries(sent.map((m) => [m.to, m]));
  assert.equal(byToken[EXPO('new-android')].title, undefined);
  assert.deepEqual(byToken[EXPO('new-android')].data, content.data);
  assert.equal(byToken[EXPO('new-android')].priority, 'high');
  assert.equal(byToken[EXPO('old-phone')].title, 'Goa trip');
  assert.equal(byToken[EXPO('old-phone')].categoryId, 'chat-message');

  // Pushes that are not chat messages stay titled on every phone.
  sent.length = 0;
  await pushService.sendToEachUser([String(ben._id)], () => content);
  assert.ok(sent.every((m) => m.title === 'Goa trip'));

  // Registered again without the flag (an older build put back), it is titled again.
  await pushService.registerToken(ben._id, EXPO('new-android'));
  const after = await User.findById(ben._id).select('chatStackTokens').lean();
  assert.deepEqual(after.chatStackTokens, []);

  // A phone signed in to by someone else leaves the first account entirely.
  await pushService.registerToken(ben._id, EXPO('shared'), { stacksChats: true });
  const cara = await makeUser({ emailVerified: true });
  await pushService.registerToken(cara._id, EXPO('shared'), { stacksChats: true });
  const bens = await User.findById(ben._id).select('pushTokens chatStackTokens').lean();
  assert.ok(!bens.pushTokens.includes(EXPO('shared')));
  assert.ok(!bens.chatStackTokens.includes(EXPO('shared')));
});

test('the app may say it stacks chats when registering its token', async (t) => {
  if (!db) {
    t.skip('no MongoDB on 127.0.0.1:27017');
    return;
  }
  const dee = await makeUser({ emailVerified: true });
  const session = jwt.sign({ sub: String(dee._id) }, env.jwtSecret, { expiresIn: '1h' });
  const res = await fetch(`${base}/api/v1/notifications/push-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session}` },
    body: JSON.stringify({ token: EXPO('dee'), stacksChats: true }),
  });
  assert.equal(res.status, 200);
  const saved = await User.findById(dee._id).select('pushTokens chatStackTokens').lean();
  assert.deepEqual(saved.pushTokens, [EXPO('dee')]);
  assert.deepEqual(saved.chatStackTokens, [EXPO('dee')]);
});
