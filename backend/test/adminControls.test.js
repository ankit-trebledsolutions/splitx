require('../testkit/safeEnv');

/**
 * Admin controls and member privacy (Rishi's brief, 11 Dec 2026):
 *   - PATCH /groups/:id/settings { chatLocked, callsDisabled }, admins only,
 *     with a chat line, a push for the chat ones and `group:settings`.
 *   - While the chat is off only admins can send (CHAT_LOCKED); reactions
 *     and system lines still go through.
 *   - While calls are off nobody can start one (CALLS_DISABLED), nothing is
 *     charged and nobody rings; "ended" still goes through.
 *   - Other members' email and phone are never sent.
 *
 * Needs MongoDB on 127.0.0.1:27017 (skipped otherwise). Pushes, sockets and
 * storage are stand-ins.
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
const CreditTransaction = require('../src/models/CreditTransaction');
const pushService = require('../src/services/push.service');
const realtime = require('../src/realtime/socket');
const storage = require('../src/storage');
const callRing = require('../src/services/callRing.service');
const streamService = require('../src/services/stream.service');

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_admin_controls';
let db = false;
let server;
let base;

const sign = (userId) => jwt.sign({ sub: String(userId) }, env.jwtSecret, { expiresIn: '1h' });
const call = async (method, url, userId, body) => {
  const res = await fetch(base + url, {
    method,
    headers: { Authorization: `Bearer ${sign(userId)}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

let n = 0;
const makeUser = (fields = {}) => {
  n += 1;
  return User.create({
    name: `Person ${n}`,
    email: `controls${n}@example.test`,
    phone: `+9198765${String(43210 + n).padStart(5, '0')}`,
    password: 'Passw0rd!x',
    emailVerified: true,
    ...fields,
  });
};

const trio = async () => {
  const admin = await makeUser({ name: 'Rishi' });
  const ben = await makeUser({ name: 'Ben' });
  const cara = await makeUser({ name: 'Cara' });
  const group = await Group.create({
    name: 'Goa trip',
    createdBy: admin._id,
    admin: admin._id,
    admins: [admin._id],
    members: [admin._id, ben._id, cara._id],
    mutedBy: [cara._id],
  });
  return { admin, ben, cara, group };
};

let events;
let pushes;
let rings;
const saved = {};
const stub = () => {
  events = [];
  pushes = [];
  rings = [];
  saved.emitToGroup = realtime.emitToGroup;
  saved.isViewingGroup = realtime.isViewingGroup;
  saved.sendToUsers = pushService.sendToUsers;
  saved.sendToEachUser = pushService.sendToEachUser;
  saved.upload = storage.upload;
  saved.ring = callRing.ring;
  saved.end = callRing.end;
  saved.setCallKind = streamService.setCallKind;
  realtime.emitToGroup = (groupId, event, payload) => events.push({ groupId, event, payload });
  realtime.isViewingGroup = () => false;
  pushService.sendToUsers = (to, message) => pushes.push({ to: to.map(String), message });
  pushService.sendToEachUser = () => {};
  storage.upload = async () => {
    throw new Error('nothing should be stored');
  };
  callRing.ring = (args) => rings.push(args);
  callRing.end = () => {};
  streamService.setCallKind = async () => {};
};
const unstub = () => {
  realtime.emitToGroup = saved.emitToGroup;
  realtime.isViewingGroup = saved.isViewingGroup;
  pushService.sendToUsers = saved.sendToUsers;
  pushService.sendToEachUser = saved.sendToEachUser;
  storage.upload = saved.upload;
  callRing.ring = saved.ring;
  callRing.end = saved.end;
  streamService.setCallKind = saved.setCallKind;
};

const withDb = (name, run) =>
  test(name, async (t) => {
    if (!db) {
      t.skip('no MongoDB on 127.0.0.1:27017');
      return;
    }
    stub();
    try {
      await run(t);
    } finally {
      unstub();
    }
  });

test.before(async () => {
  try {
    await mongoose.connect(DB_URI, { serverSelectionTimeoutMS: 2000 });
    await mongoose.connection.dropDatabase();
    db = true;
  } catch (err) {
    console.log(`adminControls database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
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

const systemLines = async (groupId) =>
  (await Message.find({ group: groupId, type: 'system' }).sort({ createdAt: 1 }).lean()).map((m) => m.text);

withDb('only an admin can change the switches; a member gets 403', async () => {
  const { ben, group } = await trio();
  const res = await call('PATCH', `/api/v1/groups/${group._id}/settings`, ben._id, { chatLocked: true });
  assert.equal(res.status, 403);
  assert.equal((await Group.findById(group._id).lean()).chatLocked, false);
  const empty = await call('PATCH', `/api/v1/groups/${group._id}/settings`, ben._id, {});
  assert.equal(empty.status, 400);
});

withDb('turning the chat off: a chat line, a push to unmuted members, group:settings, and the group says so', async () => {
  const { admin, ben, group } = await trio();
  const res = await call('PATCH', `/api/v1/groups/${group._id}/settings`, admin._id, { chatLocked: true });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.group.chatLocked, true);
  assert.equal(res.body.data.group.callsDisabled, false);
  assert.deepEqual(await systemLines(group._id), ['Rishi turned off chat. Only admins can send messages now.']);
  // Ben gets the push; Cara muted the group; Rishi did it.
  assert.equal(pushes.length, 1);
  assert.deepEqual(pushes[0].to, [String(ben._id)]);
  assert.equal(pushes[0].message.body, 'Rishi turned off chat. Only admins can send messages now.');
  assert.equal(pushes[0].message.data.type, 'chat');
  const settings = events.find((e) => e.event === 'group:settings');
  assert.deepEqual(settings.payload, { groupId: String(group._id), chatLocked: true, callsDisabled: false });

  // The same value again does nothing.
  const again = await call('PATCH', `/api/v1/groups/${group._id}/settings`, admin._id, { chatLocked: true });
  assert.equal(again.status, 200);
  assert.equal((await systemLines(group._id)).length, 1);
  assert.equal(pushes.length, 1);

  // And every group response carries both switches.
  const read = await call('GET', `/api/v1/groups/${group._id}`, ben._id);
  assert.equal(read.body.data.group.chatLocked, true);
  assert.equal(read.body.data.group.callsDisabled, false);
  const list = await call('GET', '/api/v1/groups', ben._id);
  assert.equal(list.body.data.groups.find((g) => g._id === String(group._id)).chatLocked, true);

  // Back on.
  await call('PATCH', `/api/v1/groups/${group._id}/settings`, admin._id, { chatLocked: false });
  assert.equal((await systemLines(group._id)).at(-1), 'Rishi turned chat back on.');
  assert.equal(pushes.length, 2);
});

withDb('while the chat is off a member cannot send anything, an admin can, and reactions still work', async () => {
  const { admin, ben, group } = await trio();
  const first = await call('POST', `/api/v1/groups/${group._id}/messages`, ben._id, { text: 'before' });
  assert.equal(first.status, 201);
  await call('PATCH', `/api/v1/groups/${group._id}/settings`, admin._id, { chatLocked: true });

  const refused = await call('POST', `/api/v1/groups/${group._id}/messages`, ben._id, { text: 'hello?' });
  assert.equal(refused.status, 403);
  assert.equal(refused.body.code, 'CHAT_LOCKED');
  const reply = await call('POST', `/api/v1/groups/${group._id}/messages`, ben._id, {
    text: 'reply',
    replyTo: first.body.data.message._id,
  });
  assert.equal(reply.body.code, 'CHAT_LOCKED');

  // A photo is refused before anything is stored (storage throws if reached).
  const form = new FormData();
  form.append('file', new Blob([Buffer.from('fake')], { type: 'image/jpeg' }), 'a.jpg');
  const upload = await fetch(`${base}/api/v1/groups/${group._id}/messages/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${sign(ben._id)}` },
    body: form,
  });
  assert.equal(upload.status, 403);
  assert.equal((await upload.json()).code, 'CHAT_LOCKED');

  assert.equal(await Message.countDocuments({ group: group._id, sender: ben._id }), 1);

  const fromAdmin = await call('POST', `/api/v1/groups/${group._id}/messages`, admin._id, { text: 'admins only now' });
  assert.equal(fromAdmin.status, 201);
  const reacted = await call('PUT', `/api/v1/groups/${group._id}/messages/${fromAdmin.body.data.message._id}/reaction`, ben._id, { emoji: '👍' });
  assert.equal(reacted.status, 200, JSON.stringify(reacted.body));
});

withDb('while calls are off nobody can start one, nothing is charged, nobody rings; a running call can end', async () => {
  const { admin, ben, group } = await trio();
  const res = await call('PATCH', `/api/v1/groups/${group._id}/settings`, admin._id, { callsDisabled: true });
  assert.equal(res.body.data.group.callsDisabled, true);
  assert.equal((await systemLines(group._id)).at(-1), 'Rishi turned off calls for this group.');
  assert.equal(pushes.length, 0, 'no push for the calls switch');

  for (const who of [admin, ben]) {
    const start = await call('POST', '/api/v1/stream/call-start', who._id, { groupId: String(group._id) });
    assert.equal(start.status, 403);
    assert.equal(start.body.code, 'CALLS_DISABLED');
    const started = await call('POST', '/api/v1/stream/call-event', who._id, { groupId: String(group._id), event: 'started', video: false });
    assert.equal(started.status, 403);
    assert.equal(started.body.code, 'CALLS_DISABLED');
  }
  assert.equal(rings.length, 0);
  assert.equal(await CreditTransaction.countDocuments({ user: { $in: [admin._id, ben._id] }, type: 'spend' }), 0);

  const ended = await call('POST', '/api/v1/stream/call-event', ben._id, { groupId: String(group._id), event: 'ended' });
  assert.equal(ended.status, 200);

  await call('PATCH', `/api/v1/groups/${group._id}/settings`, admin._id, { callsDisabled: false });
  assert.equal((await systemLines(group._id)).at(-1), 'Rishi turned calls back on.');
});

withDb("no response a member gets carries other members' email or phone", async () => {
  const { admin, ben, group } = await trio();
  await call('POST', `/api/v1/groups/${group._id}/messages`, admin._id, { text: 'hi all' });
  const paths = [`/api/v1/groups/${group._id}`, '/api/v1/groups', `/api/v1/groups/${group._id}/messages`];
  for (const path of paths) {
    const res = await call('GET', path, ben._id);
    assert.equal(res.status, 200, path);
    const text = JSON.stringify(res.body);
    for (const person of [admin, ben]) {
      assert.ok(!text.includes(person.email), `${path} has an email`);
      assert.ok(!text.includes(person.phone), `${path} has a phone number`);
    }
  }
  // Their own come from /auth/me.
  const me = await call('GET', '/api/v1/auth/me', ben._id);
  assert.equal(me.body.data.user.email, ben.email);
});
