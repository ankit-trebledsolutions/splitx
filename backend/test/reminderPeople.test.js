require('../testkit/safeEnv');

/**
 * "Remind one person" (Rishi's brief, 11 Dec 2026):
 *   - A task's reminder for its assignees reaches the assignees' phones: the
 *     `reminder:changed` event goes to them directly, the silent push sets the
 *     alarm, and the backup push at the time goes to any whose phone did not
 *     confirm it.
 *   - "Pick": a group reminder for chosen members (scope 'people'). Only
 *     members can be picked, it rings for them alone (not its creator unless
 *     they picked themselves: "Reminder fixes", 12 Dec 2026), and the list
 *     shows who it is for (name and photo only).
 *   - Editing or deleting one takes the alarm off every phone that no longer
 *     should ring, and a task's reminder follows its assignees.
 *   - GET /app/release says the server can do it (features.reminderPeople).
 *
 * Needs MongoDB on 127.0.0.1:27017 (skipped otherwise). Pushes and sockets are
 * stand-ins: nothing is sent.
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
const Task = require('../src/models/Task');
const Reminder = require('../src/models/Reminder');
const Message = require('../src/models/Message');
const Notification = require('../src/models/Notification');
const pushService = require('../src/services/push.service');
const realtime = require('../src/realtime/socket');
const reminderService = require('../src/services/reminder.service');
const reminderSweep = require('../src/services/reminderSweep.service');

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_reminder_people';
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
    email: `remind${n}@example.test`,
    phone: `+9198766${String(43210 + n).padStart(5, '0')}`,
    password: 'Passw0rd!x',
    emailVerified: true,
    ...fields,
  });
};

// Rishi sets reminders; Rajeev has the group muted; Cara is just there.
const team = async () => {
  const rishi = await makeUser({ name: 'Rishi Kumar' });
  const rajeev = await makeUser({ name: 'Rajeev Singh' });
  const cara = await makeUser({ name: 'Cara' });
  const outsider = await makeUser({ name: 'Not in the group' });
  const group = await Group.create({
    name: 'Goa trip',
    createdBy: rishi._id,
    admin: rishi._id,
    admins: [rishi._id],
    members: [rishi._id, rajeev._id, cara._id],
    mutedBy: [rajeev._id],
  });
  return { rishi, rajeev, cara, outsider, group };
};

const soon = (minutes = 30) => new Date(Date.now() + minutes * 60 * 1000).toISOString();
const ids = (list) => [...list].map(String).sort();

let events;
let pushes;
const saved = {};
const stub = () => {
  events = [];
  pushes = [];
  saved.emitToGroup = realtime.emitToGroup;
  saved.emitToUser = realtime.emitToUser;
  saved.emitToGroupAndUsers = realtime.emitToGroupAndUsers;
  saved.isViewingGroup = realtime.isViewingGroup;
  saved.sendToUsers = pushService.sendToUsers;
  saved.sendToEachUser = pushService.sendToEachUser;
  realtime.emitToGroup = (groupId, event) => events.push({ group: String(groupId), users: [], event });
  realtime.emitToUser = (userId, event) => events.push({ group: null, users: [String(userId)], event });
  realtime.emitToGroupAndUsers = (groupId, userIds, event) =>
    events.push({ group: String(groupId), users: userIds.map(String), event });
  realtime.isViewingGroup = () => false;
  pushService.sendToUsers = (to, message, options = {}) =>
    pushes.push({ to: to.map(String), message, silent: Boolean(options.silent) });
  pushService.sendToEachUser = () => {};
};
const unstub = () => {
  for (const key of ['emitToGroup', 'emitToUser', 'emitToGroupAndUsers', 'isViewingGroup']) realtime[key] = saved[key];
  pushService.sendToUsers = saved.sendToUsers;
  pushService.sendToEachUser = saved.sendToEachUser;
};

// The silent pushes that set or drop an alarm, by action.
const syncs = (action) =>
  pushes.filter((p) => p.silent && p.message.data?.type === 'reminder-sync' && p.message.data.action === action);
// Every person a `reminder:changed` was sent to directly.
const toldDirectly = () => new Set(events.filter((e) => e.event === 'reminder:changed').flatMap((e) => e.users));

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
    console.log(`reminderPeople database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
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

// ---------------------------------------------------------------- assignees

withDb("a task's reminder reaches its assignee's phone, even with the group muted", async () => {
  const { rishi, rajeev, cara, group } = await team();
  const task = await Task.create({ group: group._id, title: 'Book the cab', createdBy: rishi._id, assignees: [rajeev._id] });

  const res = await call('POST', `/api/v1/groups/${group._id}/reminders`, rishi._id, {
    title: 'Book the cab',
    remindAt: soon(),
    audience: 'assignees',
    task: String(task._id),
  });
  assert.equal(res.status, 201);
  const reminder = res.body.data.reminder;
  assert.equal(reminder.audience, 'assignees');

  // Rajeev's phone hears of it directly, not only through the group's room.
  assert.ok(toldDirectly().has(String(rajeev._id)));
  // The silent push that sets the alarm goes to him, and to nobody else.
  const upserts = syncs('upsert');
  assert.equal(upserts.length, 1);
  assert.deepEqual(upserts[0].to, [String(rajeev._id)]);

  // His list says it rings; Cara's says it is for the assignee.
  const mine = await call('GET', '/api/v1/reminders', rajeev._id);
  const forRajeev = mine.body.data.reminders.find((r) => r._id === reminder._id);
  assert.equal(forRajeev.rings, true);
  const hers = await call('GET', '/api/v1/reminders', cara._id);
  const forCara = hers.body.data.reminders.find((r) => r._id === reminder._id);
  assert.equal(forCara.rings, false);
  assert.equal(forCara.audience, 'assignees');

  // An edit reaches him directly too.
  events = [];
  pushes = [];
  const edited = await call('PATCH', `/api/v1/reminders/${reminder._id}`, rishi._id, { remindAt: soon(45) });
  assert.equal(edited.status, 200);
  assert.ok(toldDirectly().has(String(rajeev._id)));
  assert.deepEqual(syncs('upsert')[0].to, [String(rajeev._id)]);
});

withDb('at the time, the backup push goes to an assignee whose phone did not confirm the alarm', async () => {
  const { rishi, rajeev, group } = await team();
  const task = await Task.create({ group: group._id, title: 'Pack', createdBy: rishi._id, assignees: [rajeev._id] });
  const res = await call('POST', `/api/v1/groups/${group._id}/reminders`, rishi._id, {
    title: 'Pack',
    remindAt: soon(1),
    audience: 'assignees',
    task: String(task._id),
  });
  const id = res.body.data.reminder._id;

  pushes = [];
  await reminderSweep.sweepOnce(new Date(Date.now() + 2 * 60 * 1000));
  const backup = pushes.filter((p) => !p.silent && p.message.data?.type === 'reminder' && p.message.data.reminderId === id);
  assert.equal(backup.length, 1);
  assert.deepEqual(backup[0].to, [String(rajeev._id)]);

  // Once his phone says it has the alarm, the next one goes without a backup.
  const again = await call('POST', `/api/v1/groups/${group._id}/reminders`, rishi._id, {
    title: 'Pack again',
    remindAt: soon(1),
    audience: 'assignees',
    task: String(task._id),
  });
  const armed = await call('POST', '/api/v1/reminders/armed', rajeev._id, { ids: [again.body.data.reminder._id] });
  assert.equal(armed.status, 200);
  pushes = [];
  await reminderSweep.sweepOnce(new Date(Date.now() + 2 * 60 * 1000));
  // (The sweep may call the push service with nobody in the list: that sends nothing.)
  assert.equal(pushes.filter((p) => !p.silent && p.message.data?.type === 'reminder' && p.to.length).length, 0);
});

// ---------------------------------------------------------------- picked people

withDb('"Pick" makes a reminder for the people chosen, shown with their names', async () => {
  const { rishi, rajeev, cara, group } = await team();
  const res = await call('POST', `/api/v1/groups/${group._id}/reminders`, rishi._id, {
    title: 'Call the hotel',
    remindAt: soon(),
    scope: 'people',
    people: [String(rajeev._id)],
    repeat: null,
    repeatWeekly: false,
  });
  assert.equal(res.status, 201);
  const reminder = res.body.data.reminder;
  assert.equal(reminder.scope, 'people');
  assert.equal(reminder.audience, 'people');
  // Rishi did not pick himself: he sees it and can change it, but it does not ring for him.
  assert.equal(reminder.rings, false);
  assert.deepEqual(reminder.people, [{ _id: String(rajeev._id), name: 'Rajeev Singh', avatar: null }]);

  // It rings for Rajeev alone (his muted group does not silence it): not Rishi, not Cara.
  assert.deepEqual(syncs('upsert')[0].to, [String(rajeev._id)]);
  assert.equal(pushes.some((p) => p.silent && p.to.includes(String(rishi._id))), false);
  const ofRishi = (await call('GET', '/api/v1/reminders', rishi._id)).body.data.reminders.find((r) => r._id === reminder._id);
  assert.equal(ofRishi.rings, false);
  assert.ok(toldDirectly().has(String(rajeev._id)));

  const ofRajeev = (await call('GET', '/api/v1/reminders', rajeev._id)).body.data.reminders.find((r) => r._id === reminder._id);
  assert.equal(ofRajeev.rings, true);
  assert.equal(ofRajeev.scope, 'people');
  assert.equal(ofRajeev.people[0].name, 'Rajeev Singh');
  // Name and photo only: no email or phone of anyone.
  assert.equal(JSON.stringify(ofRajeev).includes('@example.test'), false);

  const ofCara = (await call('GET', `/api/v1/groups/${group._id}/reminders`, cara._id)).body.data.reminders.find(
    (r) => r._id === reminder._id
  );
  assert.equal(ofCara.rings, false);
  assert.equal(ofCara.scope, 'people');

  // The chat card is there for everyone; the "Reminder Set" note only for Rajeev.
  assert.equal(await Message.countDocuments({ group: group._id, reminder: reminder._id }), 1);
  const told = await Notification.find({ group: group._id, title: 'Reminder Set' }).distinct('user');
  assert.deepEqual(ids(told), [String(rajeev._id)]);
});

withDb('only members can be picked, and someone must be', async () => {
  const { rishi, outsider, group } = await team();
  const base = { title: 'Taxi', remindAt: soon(), scope: 'people' };

  const stranger = await call('POST', `/api/v1/groups/${group._id}/reminders`, rishi._id, {
    ...base,
    people: [String(outsider._id)],
  });
  assert.equal(stranger.status, 400);
  assert.equal(stranger.body.code, 'NOT_GROUP_MEMBER');

  const nobody = await call('POST', `/api/v1/groups/${group._id}/reminders`, rishi._id, { ...base, people: [] });
  assert.equal(nobody.status, 400);
  assert.equal(nobody.body.code, 'NO_PEOPLE_PICKED');

  const noList = await call('POST', `/api/v1/groups/${group._id}/reminders`, rishi._id, base);
  assert.equal(noList.status, 400);

  const junk = await call('POST', `/api/v1/groups/${group._id}/reminders`, rishi._id, { ...base, people: ['nope'] });
  assert.equal(junk.status, 400);
  assert.equal(await Reminder.countDocuments({ group: group._id }), 0);
});

withDb('changing who is picked moves the alarm, and only the creator can', async () => {
  const { rishi, rajeev, cara, outsider, group } = await team();
  const made = await call('POST', `/api/v1/groups/${group._id}/reminders`, rishi._id, {
    title: 'Sunscreen',
    remindAt: soon(),
    scope: 'people',
    people: [String(rajeev._id)],
  });
  const id = made.body.data.reminder._id;

  // Rajeev cannot change who it is for.
  const notHis = await call('PATCH', `/api/v1/reminders/${id}`, rajeev._id, { scope: 'people', people: [String(cara._id)] });
  assert.equal(notHis.status, 403);

  // Not a member: refused, nothing changed.
  const stranger = await call('PATCH', `/api/v1/reminders/${id}`, rishi._id, { scope: 'people', people: [String(outsider._id)] });
  assert.equal(stranger.status, 400);
  assert.equal(stranger.body.code, 'NOT_GROUP_MEMBER');

  // Rajeev out, Cara in.
  events = [];
  pushes = [];
  const moved = await call('PATCH', `/api/v1/reminders/${id}`, rishi._id, { scope: 'people', people: [String(cara._id)] });
  assert.equal(moved.status, 200);
  assert.deepEqual(moved.body.data.reminder.people.map((p) => p.name), ['Cara']);
  assert.deepEqual(syncs('upsert')[0].to, [String(cara._id)]);
  // Rajeev drops it, and so does Rishi in case his phone has it from before 12 Dec.
  assert.deepEqual(ids(syncs('remove')[0].to), ids([rajeev._id, rishi._id]));
  // Rajeev's open list hears of it as well, so it drops off his screen.
  assert.ok(toldDirectly().has(String(rajeev._id)));
  assert.ok(toldDirectly().has(String(cara._id)));

  // Saving the sheet again with no list (or just renaming it) keeps the people.
  const renamed = await call('PATCH', `/api/v1/reminders/${id}`, rishi._id, { title: 'Sunscreen!', scope: 'people' });
  assert.equal(renamed.status, 200);
  assert.deepEqual(renamed.body.data.reminder.people.map((p) => p.name), ['Cara']);

  // Back to everyone: the list is cleared.
  const everyone = await call('PATCH', `/api/v1/reminders/${id}`, rishi._id, { scope: 'group' });
  assert.equal(everyone.body.data.reminder.scope, 'group');
  assert.deepEqual(everyone.body.data.reminder.people, []);
  assert.deepEqual((await Reminder.findById(id).lean()).people, []);

  // And from everyone to picked, a list is needed.
  const noList = await call('PATCH', `/api/v1/reminders/${id}`, rishi._id, { scope: 'people' });
  assert.equal(noList.status, 400);
});

withDb('at the time, a picked reminder is listed and pushed only for the people it is for', async () => {
  const { rishi, rajeev, cara, group } = await team();
  const made = await call('POST', `/api/v1/groups/${group._id}/reminders`, rishi._id, {
    title: 'Check out',
    remindAt: soon(1),
    scope: 'people',
    people: [String(rajeev._id)],
  });
  const id = made.body.data.reminder._id;

  pushes = [];
  await reminderSweep.sweepOnce(new Date(Date.now() + 2 * 60 * 1000));
  const backup = pushes.filter((p) => !p.silent && p.message.data?.reminderId === id && p.to.length);
  // Only Rajeev: Rishi set it for him, so Rishi's phone shows nothing.
  assert.deepEqual(backup.map((p) => p.to), [[String(rajeev._id)]]);
  const listed = await Notification.find({ title: 'Reminder', body: '"Check out" is due now.' }).distinct('user');
  assert.deepEqual(ids(listed), [String(rajeev._id)]);

  // Picking himself as well makes it his too.
  const both = await call('POST', `/api/v1/groups/${group._id}/reminders`, rishi._id, {
    title: 'Both of us',
    remindAt: soon(1),
    scope: 'people',
    people: [String(rajeev._id), String(rishi._id)],
  });
  assert.equal(both.body.data.reminder.rings, true);
  assert.equal(ids(syncs('upsert').at(-1).to).join(), ids([rishi._id, rajeev._id]).join());
  assert.equal(listed.map(String).includes(String(cara._id)), false);
});

withDb('the early ring and a member leaving keep the people in step', async () => {
  const { rishi, rajeev, cara, group } = await team();
  const made = await call('POST', `/api/v1/groups/${group._id}/reminders`, rishi._id, {
    title: 'Flight',
    remindAt: soon(180),
    earlyMinutes: 60,
    scope: 'people',
    people: [String(rajeev._id), String(cara._id)],
  });
  const id = made.body.data.reminder._id;
  const early = await Reminder.findOne({ earlyOf: id }).lean();
  assert.equal(early.audience, 'people');
  assert.deepEqual(ids(early.people), ids([rajeev._id, cara._id]));

  await reminderService.forgetMember(group._id, cara._id);
  assert.deepEqual((await Reminder.findById(id).lean()).people.map(String), [String(rajeev._id)]);
});

withDb('Everyone, then only Rajeev, then Everyone again: every phone follows, and a delete clears them all', async () => {
  const { rishi, rajeev, cara, group } = await team();
  const made = await call('POST', `/api/v1/groups/${group._id}/reminders`, rishi._id, {
    title: 'Dinner',
    remindAt: soon(5),
    scope: 'group',
  });
  const id = made.body.data.reminder._id;
  // Every phone (Rajeev's group is muted, so not his) confirmed the alarm.
  for (const person of [rishi, cara]) await call('POST', '/api/v1/reminders/armed', person._id, { ids: [id] });

  // By mistake for Everyone: now only Rajeev.
  events = [];
  pushes = [];
  const onlyRajeev = await call('PATCH', `/api/v1/reminders/${id}`, rishi._id, { scope: 'people', people: [String(rajeev._id)] });
  assert.equal(onlyRajeev.status, 200);
  assert.deepEqual(syncs('upsert')[0].to, [String(rajeev._id)]);
  assert.deepEqual(ids(syncs('remove')[0].to), ids([rishi._id, cara._id]));
  for (const person of [rishi, cara]) assert.ok(toldDirectly().has(String(person._id)));
  // Their "my phone has it" marks are gone too.
  assert.deepEqual((await Reminder.findById(id).lean()).armedBy, []);

  // At the time it is Rajeev's alone, whatever the phones still hold.
  pushes = [];
  await reminderSweep.sweepOnce(new Date(Date.now() + 6 * 60 * 1000));
  const backup = pushes.filter((p) => !p.silent && p.message.data?.reminderId === id && p.to.length);
  assert.deepEqual(backup.map((p) => p.to), [[String(rajeev._id)]]);
  const listed = await Notification.find({ title: 'Reminder', body: '"Dinner" is due now.' }).distinct('user');
  assert.deepEqual(ids(listed), [String(rajeev._id)]);

  // Back to Everyone: every member's phone is told again.
  const second = await call('POST', `/api/v1/groups/${group._id}/reminders`, rishi._id, {
    title: 'Lunch',
    remindAt: soon(5),
    scope: 'people',
    people: [String(rajeev._id)],
  });
  const id2 = second.body.data.reminder._id;
  pushes = [];
  const everyone = await call('PATCH', `/api/v1/reminders/${id2}`, rishi._id, { scope: 'group' });
  assert.equal(everyone.status, 200);
  // Rajeev's muted group: a reminder for everyone stays quiet for him.
  assert.deepEqual(ids(syncs('upsert')[0].to), ids([rishi._id, cara._id]));
  assert.deepEqual(syncs('remove')[0]?.to ?? [], [String(rajeev._id)]);

  // Deleted: everyone who had it drops it.
  pushes = [];
  const gone = await call('DELETE', `/api/v1/reminders/${id2}`, rishi._id);
  assert.equal(gone.status, 200);
  assert.deepEqual(ids(syncs('remove')[0].to), ids([rishi._id, rajeev._id, cara._id]));
  pushes = [];
  await reminderSweep.sweepOnce(new Date(Date.now() + 6 * 60 * 1000));
  assert.equal(pushes.filter((p) => !p.silent && p.message.data?.reminderId === id2 && p.to.length).length, 0);
});

withDb("a task given to someone else moves its alarm: the old assignee's phone drops it", async () => {
  const { rishi, rajeev, cara, group } = await team();
  const task = await Task.create({ group: group._id, title: 'Fuel', createdBy: rishi._id, assignees: [rajeev._id] });
  const made = await call('POST', `/api/v1/groups/${group._id}/reminders`, rishi._id, {
    title: 'Fuel',
    remindAt: soon(5),
    audience: 'assignees',
    task: String(task._id),
  });
  const id = made.body.data.reminder._id;
  // Rishi gave it away: his own phone is never told to ring.
  assert.equal(made.body.data.reminder.rings, false);
  assert.deepEqual(syncs('upsert')[0].to, [String(rajeev._id)]);
  await call('POST', '/api/v1/reminders/armed', rajeev._id, { ids: [id] });

  events = [];
  pushes = [];
  const moved = await call('PATCH', `/api/v1/tasks/${task._id}`, rishi._id, { assignees: [String(cara._id)] });
  assert.equal(moved.status, 200);
  assert.deepEqual(syncs('upsert')[0].to, [String(cara._id)]);
  assert.deepEqual(syncs('remove')[0].to, [String(rajeev._id)]);
  assert.ok(toldDirectly().has(String(rajeev._id)));
  assert.ok(toldDirectly().has(String(cara._id)));
  assert.deepEqual((await Reminder.findById(id).lean()).armedBy, []);

  const ofCara = (await call('GET', '/api/v1/reminders', cara._id)).body.data.reminders.find((r) => r._id === id);
  assert.equal(ofCara.rings, true);
  const ofRajeev = (await call('GET', '/api/v1/reminders', rajeev._id)).body.data.reminders.find((r) => r._id === id);
  assert.equal(ofRajeev.rings, false);

  // Cara's phone did not confirm: at the time she gets the backup push, nobody else.
  pushes = [];
  await reminderSweep.sweepOnce(new Date(Date.now() + 6 * 60 * 1000));
  const backup = pushes.filter((p) => !p.silent && p.message.data?.reminderId === id && p.to.length);
  assert.deepEqual(backup.map((p) => p.to), [[String(cara._id)]]);
});

// ---------------------------------------------------------------- the switch

withDb('GET /app/release tells the app the server can do "Pick"', async () => {
  const { rishi } = await team();
  const res = await call('GET', '/api/v1/app/release', rishi._id);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.release.features.reminderPeople, true);
});
