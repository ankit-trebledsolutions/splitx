require('../testkit/safeEnv');

/**
 * More than one admin per group (Rishi's server brief, 12 Dec 2026, item 1):
 * `admins` on every group, PATCH /groups/:id/members/:memberId/role, never
 * fewer than one admin, every admin check reading the list, leaving without a
 * successor while other admins stay, and the start-up step that fills in
 * groups made before it.
 *
 * The database tests use a local MongoDB (127.0.0.1:27017) in their own
 * database and are skipped when none answers. Nothing leaves this machine.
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
const Notification = require('../src/models/Notification');
const pushService = require('../src/services/push.service');
const realtime = require('../src/realtime/socket');
const { adminIdsOf, isGroupAdmin } = require('../src/utils/groupAdmins');
const { fillAdmins } = require('../src/migrations/groupAdmins');

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const C = 'cccccccccccccccccccccccc';

// --- Rules (no database) -------------------------------------------------------

test('the admin list wins; without one, the single admin, then the creator', () => {
  assert.deepEqual(adminIdsOf({ admins: [B, A], admin: B, createdBy: C }), [B, A]);
  assert.deepEqual(adminIdsOf({ admins: [], admin: B, createdBy: C }), [B]);
  assert.deepEqual(adminIdsOf({ admin: null, createdBy: C }), [C]);
  assert.deepEqual(adminIdsOf(null), []);
});

test('populated people and ObjectIds count the same as plain ids, each once', () => {
  const group = { admins: [{ _id: new mongoose.Types.ObjectId(A), name: 'Asha' }, new mongoose.Types.ObjectId(B), A] };
  assert.deepEqual(adminIdsOf(group), [A, B]);
  assert.equal(isGroupAdmin(group, B), true);
  assert.equal(isGroupAdmin(group, new mongoose.Types.ObjectId(A)), true);
  assert.equal(isGroupAdmin(group, C), false);
  assert.equal(isGroupAdmin(group, null), false);
});

test('a group sent to the app always carries admins and a first admin', () => {
  const g = new Group({ name: 'Old trip', createdBy: A, members: [A, B] });
  const json = g.toJSON();
  assert.deepEqual(json.admins, [A]);
  assert.equal(String(json.admin), A);
  const several = new Group({ name: 'Goa', createdBy: A, admin: B, admins: [B, A], members: [A, B] }).toJSON();
  assert.deepEqual(several.admins, [B, A]);
  assert.equal(String(several.admin), B);
});

// --- Through the API -------------------------------------------------------------

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_group_admins';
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
    console.log(`group admin database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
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
const person = (name) => {
  counter += 1;
  return User.create({
    name,
    email: `admins${counter}@example.com`,
    password: 'password123',
    emailVerified: true,
    username: `admins${counter}`,
    phone: `+9198220000${String(counter).padStart(2, '0')}`,
  });
};

// Rishi runs a trip with Aman and Chen. `legacy`: made before `admins` existed.
const trip = async ({ legacy = false } = {}) => {
  const rishi = await person('Rishi');
  const aman = await person('Aman');
  const chen = await person('Chen');
  const group = await Group.create({
    name: 'Goa',
    members: [rishi._id, aman._id, chen._id],
    createdBy: rishi._id,
    admin: rishi._id,
    ...(legacy ? {} : { admins: [rishi._id] }),
  });
  if (legacy) await Group.collection.updateOne({ _id: group._id }, { $unset: { admins: '' } });
  return { rishi, aman, chen, group };
};

const role = (group, member, as, value) =>
  call('PATCH', `/groups/${group._id}/members/${member._id}/role`, { as, body: { role: value } });

const chatTexts = async (group) =>
  (await Message.find({ group: group._id, type: 'system' }).sort({ createdAt: 1 }).lean()).map((m) => m.text);

withDb('a new group lists its creator as its only admin', async () => {
  const maya = await person('Maya');
  const res = await call('POST', '/groups', { as: maya, body: { name: 'Flat', groupType: 'home' } });
  assert.equal(res.status, 201);
  assert.deepEqual(res.data.group.admins, [String(maya._id)]);
  assert.equal(String(res.data.group.admin), String(maya._id));
});

withDb('an admin makes a member an admin: the list, GET /groups and the chat all show it', async () => {
  const { rishi, aman, group } = await trip();
  const res = await role(group, aman, rishi, 'admin');
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.group.admins, [String(rishi._id), String(aman._id)]);
  assert.equal(String(res.data.group.admin), String(rishi._id), 'the first admin stays `admin`');

  const list = await call('GET', '/groups', { as: aman });
  assert.deepEqual(list.data.groups[0].admins, [String(rishi._id), String(aman._id)]);
  const one = await call('GET', `/groups/${group._id}`, { as: aman });
  assert.deepEqual(one.data.group.admins, [String(rishi._id), String(aman._id)]);
  assert.deepEqual(await chatTexts(group), ['Rishi made Aman an admin']);

  // Asking again changes nothing and says nothing.
  const again = await role(group, aman, rishi, 'admin');
  assert.equal(again.status, 200);
  assert.deepEqual(await chatTexts(group), ['Rishi made Aman an admin']);
});

withDb('the person made or dismissed as admin is told, and nobody else (12 Dec 2026)', async (t) => {
  const { rishi, aman, chen, group } = await trip();
  const pushes = [];
  const events = [];
  t.mock.method(pushService, 'sendToUsers', (to, message) => pushes.push({ to: to.map(String), message }));
  t.mock.method(realtime, 'emitToGroup', (groupId, event) => events.push({ groupId: String(groupId), event }));
  const listOf = async (who) =>
    (await Notification.find({ user: who._id, group: group._id }).lean()).map((n) => `${n.type}|${n.title}|${n.body}`);

  await role(group, aman, rishi, 'admin');
  assert.deepEqual(pushes, [
    {
      to: [String(aman._id)],
      message: { title: 'Goa', body: 'Rishi made you an admin', data: { type: 'group', groupId: String(group._id) } },
    },
  ]);
  assert.deepEqual(await listOf(aman), ['member|Goa|Rishi made you an admin']);
  assert.deepEqual(await listOf(rishi), []);
  assert.deepEqual(await listOf(chen), []);
  // Anyone with the group open sees the badge straight away.
  assert.ok(events.some((e) => e.event === 'group:changed' && e.groupId === String(group._id)));

  // Already an admin: nothing new.
  await role(group, aman, rishi, 'admin');
  assert.equal(pushes.length, 1);

  // Dismissed: told the same way.
  await role(group, aman, rishi, 'member');
  assert.deepEqual(pushes[1].to, [String(aman._id)]);
  assert.equal(pushes[1].message.body, 'Rishi removed you as admin');
  assert.deepEqual(await listOf(aman), ['member|Goa|Rishi made you an admin', 'member|Goa|Rishi removed you as admin']);

  // Stepping down yourself tells nobody.
  await role(group, aman, rishi, 'admin');
  await role(group, aman, aman, 'member');
  assert.equal(pushes.length, 3);
  assert.deepEqual(await listOf(chen), []);
});

withDb('only an admin may change who is an admin', async () => {
  const { aman, chen, group } = await trip();
  const res = await role(group, chen, aman, 'admin');
  assert.equal(res.status, 403);
  assert.equal(res.body.code, 'ADMIN_ONLY');
  const fresh = await Group.findById(group._id).lean();
  assert.equal(fresh.admins.length, 1);
});

withDb('the role must be admin or member, for somebody in the group', async () => {
  const { rishi, aman, group } = await trip();
  assert.equal((await role(group, aman, rishi, 'owner')).status, 400);
  const outsider = await person('Zoe');
  assert.equal((await role(group, outsider, rishi, 'admin')).status, 404);
});

withDb('a second admin can do everything the first can, and dismiss them', async () => {
  const { rishi, aman, chen, group } = await trip();
  await role(group, aman, rishi, 'admin');

  const lists = await call('PATCH', `/groups/${group._id}`, { as: aman, body: { lists: ['todo', 'grocery'] } });
  assert.equal(lists.status, 200, 'lists');

  const dismissed = await role(group, rishi, aman, 'member');
  assert.equal(dismissed.status, 200);
  assert.deepEqual(dismissed.data.group.admins, [String(aman._id)]);
  assert.equal(String(dismissed.data.group.admin), String(aman._id), '`admin` follows the first admin');
  assert.deepEqual(await chatTexts(group), ['Rishi made Aman an admin', 'Aman dismissed Rishi as admin']);

  // Rishi is a plain member now.
  assert.equal((await role(group, chen, rishi, 'admin')).status, 403);
  assert.equal((await call('DELETE', `/groups/${group._id}/members/${chen._id}`, { as: rishi })).status, 403);
  // Aman, the admin now, can remove people.
  assert.equal((await call('DELETE', `/groups/${group._id}/members/${chen._id}`, { as: aman })).status, 200);
});

withDb('the last admin cannot be dismissed (400 LAST_ADMIN), not even by themselves', async () => {
  const { rishi, group } = await trip();
  const res = await role(group, rishi, rishi, 'member');
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'LAST_ADMIN');
  assert.deepEqual((await Group.findById(group._id).lean()).admins.map(String), [String(rishi._id)]);
});

withDb('an admin can step down while another admin stays', async () => {
  const { rishi, aman, group } = await trip();
  await role(group, aman, rishi, 'admin');
  const res = await role(group, rishi, rishi, 'member');
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.group.admins, [String(aman._id)]);
  assert.equal((await chatTexts(group)).at(-1), 'Rishi is no longer an admin');
});

withDb('two admins dismissing each other at once leave exactly one admin', async () => {
  const { rishi, aman, group } = await trip();
  await role(group, aman, rishi, 'admin');
  const [first, second] = await Promise.all([role(group, aman, rishi, 'member'), role(group, rishi, aman, 'member')]);
  const statuses = [first.status, second.status].sort();
  assert.deepEqual(statuses, [200, 400]);
  assert.equal((await Group.findById(group._id).lean()).admins.length, 1);
});

withDb('a group from before the admin list works straight away', async () => {
  const { rishi, aman, group } = await trip({ legacy: true });
  const before = await call('GET', `/groups/${group._id}`, { as: aman });
  assert.deepEqual(before.data.group.admins, [String(rishi._id)]);
  const res = await role(group, aman, rishi, 'admin');
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.group.admins, [String(rishi._id), String(aman._id)]);
});

withDb('leaving while another admin stays needs no successor', async () => {
  const { rishi, aman, chen, group } = await trip();
  await role(group, aman, rishi, 'admin');
  const res = await call('POST', `/groups/${group._id}/leave`, { as: rishi, body: {} });
  assert.equal(res.status, 200);
  const fresh = await Group.findById(group._id).lean();
  assert.deepEqual(fresh.admins.map(String), [String(aman._id)]);
  assert.equal(String(fresh.admin), String(aman._id));
  assert.deepEqual(fresh.members.map(String), [String(aman._id), String(chen._id)]);
});

withDb('the last admin leaving a group of three still has to choose who takes over', async () => {
  const { rishi, chen, group } = await trip();
  const refused = await call('POST', `/groups/${group._id}/leave`, { as: rishi, body: {} });
  assert.equal(refused.status, 400);
  const res = await call('POST', `/groups/${group._id}/leave`, { as: rishi, body: { newAdminId: String(chen._id) } });
  assert.equal(res.status, 200);
  const fresh = await Group.findById(group._id).lean();
  assert.deepEqual(fresh.admins.map(String), [String(chen._id)]);
  assert.equal(String(fresh.admin), String(chen._id));
  assert.equal((await chatTexts(group)).at(-1), 'Chen is now a group admin');
});

withDb('a removed admin comes off the admin list', async () => {
  const { rishi, aman, group } = await trip();
  await role(group, aman, rishi, 'admin');
  const res = await call('DELETE', `/groups/${group._id}/members/${rishi._id}`, { as: aman });
  assert.equal(res.status, 200);
  const fresh = await Group.findById(group._id).lean();
  assert.deepEqual(fresh.admins.map(String), [String(aman._id)]);
  assert.equal(String(fresh.admin), String(aman._id));
});

withDb('any admin can delete the group', async () => {
  const { rishi, aman, chen, group } = await trip();
  await role(group, aman, rishi, 'admin');
  assert.equal((await call('DELETE', `/groups/${group._id}`, { as: chen })).status, 403);
  assert.equal((await call('DELETE', `/groups/${group._id}`, { as: aman })).status, 200);
  assert.equal(await Group.exists({ _id: group._id }), null);
});

withDb('the start-up step lists each older group’s admin, or its creator, and leaves the rest alone', async () => {
  const rishi = await person('Rishi');
  const aman = await person('Aman');
  const [withAdmin, creatorOnly, done] = await Group.create([
    { name: 'Old with admin', members: [rishi._id, aman._id], createdBy: rishi._id, admin: aman._id },
    { name: 'Oldest', members: [rishi._id], createdBy: rishi._id, admin: null },
    { name: 'New', members: [rishi._id, aman._id], createdBy: rishi._id, admin: aman._id, admins: [aman._id, rishi._id] },
  ]);
  await Group.collection.updateMany({ _id: { $in: [withAdmin._id, creatorOnly._id] } }, { $unset: { admins: '' } });

  await fillAdmins();
  const read = async (g) => Group.findById(g._id).lean();
  assert.deepEqual((await read(withAdmin)).admins.map(String), [String(aman._id)]);
  const oldest = await read(creatorOnly);
  assert.deepEqual(oldest.admins.map(String), [String(rishi._id)]);
  assert.equal(String(oldest.admin), String(rishi._id));
  assert.deepEqual((await read(done)).admins.map(String), [String(aman._id), String(rishi._id)]);

  // A second run finds nothing to do.
  const again = await fillAdmins();
  assert.equal(again.modifiedCount, 0);
});
