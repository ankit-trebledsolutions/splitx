require('../testkit/safeEnv');

/**
 * End-to-end smoke test of the Tasks module (spec of 3 Dec 2026, section 3):
 * the real Express app over HTTP and a throwaway local database. Pushes and
 * socket events are recorded instead of sent, so nothing real is touched
 * (see testkit/safeEnv.js).
 *
 *   npm run smoke:tasks                       needs a local mongod on 27017
 *   SMOKE_MONGO_BASE=mongodb://127.0.0.1:27018 npm run smoke:tasks
 *   SMOKE_EXAMPLES_OUT=C:/some/file.json npm run smoke:tasks
 *
 * With SMOKE_EXAMPLES_OUT set, real responses (a group, a task, a reminder,
 * My Day) are written to that file: the example JSON for the app developers.
 *
 * A host other than 127.0.0.1 / localhost is refused before anything connects.
 * The database is named splix_tasks_smoke_<timestamp> and dropped at the end.
 * Exits 0 only when every case passes.
 */
const assert = require('node:assert/strict');
const fs = require('fs');

const DB_PREFIX = 'splix_tasks_smoke_';
const MONGO_BASE = (process.env.SMOKE_MONGO_BASE || 'mongodb://127.0.0.1:27017').replace(/\/+$/, '');
const EXAMPLES_OUT = process.env.SMOKE_EXAMPLES_OUT || '';
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const print = console.log.bind(console);

let dropThrowawayDatabase = async () => {};

const main = async () => {
  process.env.MONGODB_URI = `${MONGO_BASE}/${DB_PREFIX}${Date.now()}`;

  const env = require('../src/config/env');
  require('../testkit/safeEnv').assertSafe(env);

  const mongoose = require('mongoose');
  const jwt = require('jsonwebtoken');
  const app = require('../src/app');
  const connectDB = require('../src/config/db');
  const realtime = require('../src/realtime/socket');
  const pushService = require('../src/services/push.service');
  const reminderSweep = require('../src/services/reminderSweep.service');
  const User = require('../src/models/User');
  const Group = require('../src/models/Group');
  const Task = require('../src/models/Task');
  const Reminder = require('../src/models/Reminder');
  const Message = require('../src/models/Message');
  const Notification = require('../src/models/Notification');

  await connectDB();
  const dbName = mongoose.connection.name;
  dropThrowawayDatabase = async () => {
    assert.ok(dbName.startsWith(DB_PREFIX), `refusing to drop "${dbName}"`);
    await mongoose.connection.dropDatabase();
  };
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));

  const server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;

  // ---- Seams ---------------------------------------------------------------

  const events = [];
  realtime.emitToGroup = (groupId, event, payload) => events.push({ room: `group:${groupId}`, event, payload });
  realtime.emitToUser = (userId, event, payload) => events.push({ room: `user:${userId}`, event, payload });
  const taskEvents = () => events.filter((e) => e.event === 'task:changed');

  const pushes = [];
  pushService.sendToUsers = async (userIds, message, options = {}) => {
    if (!userIds.length) return;
    pushes.push({ to: userIds.map(String).sort(), message, silent: Boolean(options.silent) });
  };
  const syncs = (action, reminderId) =>
    pushes.filter(
      (p) =>
        p.silent &&
        p.message.data.action === action &&
        (!reminderId || String(p.message.data.reminder?._id ?? p.message.data.reminderId) === String(reminderId))
    );
  const visible = () => pushes.filter((p) => !p.silent);

  // ---- Fixtures ------------------------------------------------------------

  let userCount = 0;
  const makeUser = (name) => {
    userCount += 1;
    return User.create({ name, email: `smoke${userCount}@example.test`, googleId: `smoke-${userCount}` });
  };

  // users[0] is the admin.
  const makeGroup = async (fields = {}) => {
    const users = [await makeUser('Asha Rao'), await makeUser('Ben Okafor'), await makeUser('Cara Lind')];
    const group = await Group.create({
      name: 'Flat 4B',
      groupType: 'home',
      lists: ['grocery', 'chore', 'bill'],
      createdBy: users[0]._id,
      admin: users[0]._id,
      members: users.map((user) => user._id),
      ...fields,
    });
    return { group, users, asha: users[0], ben: users[1], cara: users[2] };
  };

  const id = (doc) => String(doc._id);
  const ids = (docs) => docs.map(id).sort();
  const inHours = (hours) => new Date(Date.now() + hours * HOUR_MS).toISOString();

  const call = async (user, method, url, body) => {
    const res = await fetch(`${base}${url}`, {
      method,
      headers: {
        Authorization: `Bearer ${jwt.sign({ sub: id(user) }, env.jwtSecret)}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, `expected HTTP ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body.data;
  };

  const addTask = async (user, group, body) =>
    ok(await call(user, 'POST', `/groups/${id(group)}/tasks`, { title: 'Milk', ...body }), 201).task;
  const patchTask = async (user, task, body) => ok(await call(user, 'PATCH', `/tasks/${task._id}`, body)).task;
  const getTask = async (user, task) => ok(await call(user, 'GET', `/tasks/${task._id}`)).task;
  const listTasks = async (user, group, query = '') =>
    ok(await call(user, 'GET', `/groups/${id(group)}/tasks${query}`)).tasks;
  const addReminder = async (user, group, body) =>
    ok(
      await call(user, 'POST', `/groups/${id(group)}/reminders`, { title: 'Pay the rent', remindAt: inHours(3), ...body }),
      201
    ).reminder;
  const groupReminders = async (user, group) =>
    ok(await call(user, 'GET', `/groups/${id(group)}/reminders`)).reminders;
  const myReminders = async (user) => ok(await call(user, 'GET', '/reminders')).reminders;

  const examples = {};

  // ---- Runner --------------------------------------------------------------

  const results = [];
  let currentSection = '';
  const section = (title) => {
    currentSection = title;
    print(`\n${title}`);
  };

  const check = async (name, fn) => {
    events.length = 0;
    pushes.length = 0;
    try {
      await fn();
      results.push({ section: currentSection, name, ok: true });
      print(`  ok    ${name}`);
    } catch (err) {
      results.push({ section: currentSection, name, ok: false });
      print(`  FAIL  ${name}\n        ${String(err.message).split('\n').join('\n        ')}`);
    }
  };

  // ---- Groups --------------------------------------------------------------

  section('Group types and lists');

  await check('a Home group is created with its lists and gives them back', async () => {
    const asha = await makeUser('Asha Rao');
    const made = ok(
      await call(asha, 'POST', '/groups', { name: 'Flat 4B', groupType: 'home', lists: ['grocery', 'chore', 'bill'] }),
      201
    ).group;
    assert.equal(made.groupType, 'home');
    assert.deepEqual(made.lists, ['grocery', 'chore', 'bill']);

    const read = ok(await call(asha, 'GET', `/groups/${made._id}`)).group;
    assert.deepEqual(read.lists, ['grocery', 'chore', 'bill']);
    examples['POST /groups (Home with lists)'] = made;
  });

  await check('every new group type is accepted; a group made without lists has the plain one', async () => {
    const asha = await makeUser('Asha Rao');
    for (const groupType of ['work', 'event', 'family', 'couple', 'study', 'habits', 'other']) {
      const made = ok(await call(asha, 'POST', '/groups', { name: `My ${groupType}`, groupType }), 201).group;
      assert.equal(made.groupType, groupType);
      assert.deepEqual(made.lists, ['todo']);
    }
    assert.equal((await call(asha, 'POST', '/groups', { name: 'Nope', groupType: 'office' })).status, 400);
  });

  await check('a group stored before lists existed reads as ["todo"], also in the groups list', async () => {
    const { group, asha } = await makeGroup();
    await Group.collection.updateOne({ _id: group._id }, { $unset: { lists: '' } });
    assert.deepEqual(ok(await call(asha, 'GET', `/groups/${id(group)}`)).group.lists, ['todo']);
    const mine = ok(await call(asha, 'GET', '/groups')).groups;
    assert.deepEqual(mine.find((g) => g._id === id(group)).lists, ['todo']);
  });

  await check('the admin changes the lists; a member cannot; bad keys are refused', async () => {
    const { group, asha, ben } = await makeGroup();
    const before = (await Group.findById(group._id)).updatedAt.getTime();

    const changed = ok(await call(asha, 'PATCH', `/groups/${id(group)}`, { lists: ['grocery', 'repair'] })).group;
    assert.deepEqual(changed.lists, ['grocery', 'repair']);
    // Not activity: the group must not jump to the top of everyone's list.
    assert.equal((await Group.findById(group._id)).updatedAt.getTime(), before);
    assert.equal(events.filter((e) => e.event === 'group:changed').length, 1);

    const refused = await call(ben, 'PATCH', `/groups/${id(group)}`, { lists: ['todo'] });
    assert.equal(refused.status, 403);
    assert.equal(refused.body.code, 'LISTS_FORBIDDEN');

    for (const lists of [[], ['Grocery List'], ['grocery', 'grocery'], 'grocery']) {
      assert.equal((await call(asha, 'PATCH', `/groups/${id(group)}`, { lists })).status, 400, JSON.stringify(lists));
    }
    // Only lists can be changed here.
    assert.equal((await call(asha, 'PATCH', `/groups/${id(group)}`, { lists: ['todo'], name: 'X' })).status, 400);
  });

  // ---- Tasks ---------------------------------------------------------------

  section('Task fields');

  await check('a grocery item keeps list, quantity and section, and stays out of the chat', async () => {
    const { group, asha } = await makeGroup();
    const task = await addTask(asha, group, { title: 'Onions', list: 'grocery', quantity: '1 kg', section: 'vegetables' });
    assert.equal(task.list, 'grocery');
    assert.equal(task.quantity, '1 kg');
    assert.equal(task.section, 'vegetables');
    assert.equal(task.stage, null);

    assert.equal(await Message.countDocuments({ group: group._id }), 0);
    assert.equal(await Notification.countDocuments({ group: group._id }), 0);
    assert.equal(visible().length, 0);

    // The other phones still hear of it, with the task itself.
    assert.equal(taskEvents().length, 1);
    assert.equal(taskEvents()[0].room, `group:${id(group)}`);
    assert.equal(taskEvents()[0].payload.action, 'created');
    assert.equal(taskEvents()[0].payload.task.quantity, '1 kg');
  });

  await check('a chore gets its chat card and notification, unless it is a starter item (quiet)', async () => {
    const { group, asha, ben, cara } = await makeGroup();
    await addTask(asha, group, { title: 'Take out the trash', list: 'chore', quiet: true });
    assert.equal(await Message.countDocuments({ group: group._id }), 0);
    assert.equal(visible().length, 0);

    await addTask(asha, group, { title: 'Clean the kitchen', list: 'chore' });
    assert.equal(await Message.countDocuments({ group: group._id, type: 'task' }), 1);
    assert.deepEqual(visible().map((p) => p.to), [ids([ben, cara])]);
    // `quiet` is an instruction, not something stored.
    assert.equal('quiet' in (await Task.findOne({ title: 'Clean the kitchen' }).lean()), false);
  });

  await check('an old app that sends none of the new fields gets a plain to-do', async () => {
    const { group, asha } = await makeGroup();
    const task = await addTask(asha, group, { title: 'Book tickets', priority: 'high' });
    assert.equal(task.list, 'todo');
    assert.equal(task.stage, null);
    assert.equal(task.alert, null);
    assert.equal(await Message.countDocuments({ group: group._id, type: 'task' }), 1);
  });

  await check('?list= filters; "todo" also finds tasks stored before lists existed', async () => {
    const { group, asha } = await makeGroup();
    await addTask(asha, group, { title: 'Milk', list: 'grocery' });
    await addTask(asha, group, { title: 'Rent', list: 'bill', amount: 18000 });
    await addTask(asha, group, { title: 'Call the plumber' });
    const legacy = await addTask(asha, group, { title: 'Old task' });
    await Task.collection.updateOne({ _id: new mongoose.Types.ObjectId(legacy._id) }, { $unset: { list: '' } });

    assert.equal((await listTasks(asha, group)).length, 4);
    assert.deepEqual((await listTasks(asha, group, '?list=grocery')).map((t) => t.title), ['Milk']);
    const bills = await listTasks(asha, group, '?list=bill');
    assert.equal(bills[0].amount, 18000);
    const todos = await listTasks(asha, group, '?list=todo');
    assert.deepEqual(todos.map((t) => t.title).sort(), ['Call the plumber', 'Old task']);
    assert.equal(todos.find((t) => t.title === 'Old task').list, 'todo');
    assert.equal((await call(asha, 'GET', `/groups/${id(group)}/tasks?list=Not%20A%20Key`)).status, 400);
  });

  await check('bad values are refused before anything is stored', async () => {
    const { group, asha } = await makeGroup();
    const url = `/groups/${id(group)}/tasks`;
    for (const body of [
      { list: 'Grocery List' },
      { stage: 'review' },
      { amount: -5 },
      { amount: 'a lot' },
      { quantity: 'x'.repeat(61) },
      { alert: { kind: 'timer', minutes: 0 } },
      { alert: { kind: 'siren' } },
      // A reminder cannot be named on a task that does not exist yet.
      { alert: { kind: 'reminder', reminderId: id(group) } },
    ]) {
      assert.equal((await call(asha, 'POST', url, { title: 'Milk', ...body })).status, 400, JSON.stringify(body));
    }
    assert.equal(await Task.countDocuments({ group: group._id }), 0);
  });

  section('Ticking, the board, claiming');

  await check('ticking Milk: "who and when" is kept, the other phones are told, no chat card', async () => {
    const { group, asha, ben } = await makeGroup();
    const milk = await addTask(asha, group, { title: 'Milk', list: 'grocery', quantity: '2 L', section: 'dairy' });
    events.length = 0;

    const ticked = await patchTask(ben, milk, { status: 'done' });
    assert.equal(ticked.status, 'done');
    assert.equal(ticked.completedBy.name, 'Ben Okafor');
    assert.ok(ticked.completedAt);
    assert.equal(taskEvents().length, 1);
    assert.equal(taskEvents()[0].payload.action, 'updated');
    assert.equal(taskEvents()[0].payload.task.completedBy.name, 'Ben Okafor');
    assert.equal(await Message.countDocuments({ group: group._id }), 0);

    const back = await patchTask(asha, milk, { status: 'open' });
    assert.equal(back.completedBy, null);
    assert.equal(back.completedAt, null);
  });

  await check('ticking a chore still posts "Task completed", and reopening takes the card back', async () => {
    const { group, asha, ben } = await makeGroup();
    const chore = await addTask(asha, group, { title: 'Water the plants', list: 'chore', quiet: true });
    await patchTask(ben, chore, { status: 'done' });
    assert.equal(await Message.countDocuments({ group: group._id, type: 'task_done' }), 1);
    await patchTask(ben, chore, { status: 'open' });
    assert.equal(await Message.countDocuments({ group: group._id, type: 'task_done' }), 0);
  });

  await check('a work card starts in To do; moving it to Done finishes it, and the reverse', async () => {
    const { group, asha, ben } = await makeGroup({ groupType: 'work', lists: ['work'] });
    const card = await addTask(asha, group, { title: 'Update the tracker', list: 'work', priority: 'high' });
    assert.equal(card.stage, 'todo');
    assert.equal(card.status, 'open');

    const doing = await patchTask(ben, card, { stage: 'doing' });
    assert.equal(doing.stage, 'doing');
    assert.equal(doing.status, 'open');

    const done = await patchTask(ben, card, { stage: 'done' });
    assert.equal(done.status, 'done');
    assert.equal(done.completedBy.name, 'Ben Okafor');

    // An old app unticks it: back to the first column.
    const reopened = await patchTask(asha, card, { status: 'open' });
    assert.equal(reopened.stage, 'todo');
    assert.equal(reopened.completedBy, null);

    // And ticks it: the card moves to Done.
    const ticked = await patchTask(asha, card, { status: 'done' });
    assert.equal(ticked.stage, 'done');

    // Dragged out of Done: open again.
    const dragged = await patchTask(asha, card, { stage: 'doing' });
    assert.equal(dragged.status, 'open');
    assert.equal(dragged.completedAt, null);

    // A card made straight in Done is a finished task.
    const made = await addTask(asha, group, { title: 'Weekly team sync', list: 'work', stage: 'done' });
    assert.equal(made.status, 'done');
    assert.equal(made.completedBy.name, 'Asha Rao');
  });

  await check('"I\'ll bring it": one claimer, shown by name, given back only by the right people', async () => {
    const { group, asha, ben, cara } = await makeGroup({ groupType: 'trip', lists: ['before_trip', 'packing', 'on_trip'] });
    const speaker = await addTask(cara, group, { title: 'Speaker', list: 'packing', section: 'shared' });

    const claimed = await patchTask(ben, speaker, { claimedBy: id(ben) });
    assert.equal(claimed.claimedBy.name, 'Ben Okafor');
    assert.ok(claimed.claimedAt);
    // Not an assignee.
    assert.deepEqual(claimed.assignees, []);

    const taken = await call(asha, 'PATCH', `/tasks/${speaker._id}`, { claimedBy: id(asha) });
    assert.equal(taken.status, 409);
    assert.equal(taken.body.code, 'CLAIM_TAKEN');

    const forOther = await call(asha, 'PATCH', `/tasks/${speaker._id}`, { claimedBy: id(cara) });
    assert.equal(forOther.status, 403);
    assert.equal(forOther.body.code, 'CLAIM_NOT_SELF');

    const { users } = await makeGroup();
    const dan = users[1];
    await Group.updateOne({ _id: group._id }, { $push: { members: dan._id } });
    const notYours = await call(dan, 'PATCH', `/tasks/${speaker._id}`, { claimedBy: null });
    assert.equal(notYours.status, 403);
    assert.equal(notYours.body.code, 'CLAIM_NOT_YOURS');
    assert.equal((await getTask(asha, speaker)).claimedBy.name, 'Ben Okafor');

    const freed = await patchTask(ben, speaker, { claimedBy: null });
    assert.equal(freed.claimedBy, null);
    assert.equal(freed.claimedAt, null);

    // Two phones at the same moment: exactly one wins.
    const race = await Promise.all([
      call(asha, 'PATCH', `/tasks/${speaker._id}`, { claimedBy: id(asha) }),
      call(cara, 'PATCH', `/tasks/${speaker._id}`, { claimedBy: id(cara) }),
    ]);
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  });

  await check('subtasks have ids and keep them through an edit', async () => {
    const { group, asha } = await makeGroup({ groupType: 'work', lists: ['work'] });
    const card = await addTask(asha, group, {
      title: 'Ship the release',
      list: 'work',
      subtasks: [{ title: 'Write notes' }, { title: 'Tag the build' }],
    });
    const [notes, tag] = card.subtasks;
    assert.ok(notes._id && tag._id);

    const edited = await patchTask(asha, card, {
      subtasks: [{ _id: notes._id, title: 'Write notes', done: true }, { _id: tag._id, title: 'Tag the build' }, { title: 'Tell the team' }],
    });
    assert.deepEqual(edited.subtasks.map((s) => s._id).slice(0, 2), [notes._id, tag._id]);
    assert.deepEqual(edited.subtasks.map((s) => s.done), [true, false, false]);
    assert.ok(edited.subtasks[2]._id);
  });

  await check('a timer: the choice is kept, a running one names who, and finishing the task ends it', async () => {
    const { group, asha, ben } = await makeGroup({ groupType: 'work', lists: ['work'] });
    const card = await addTask(asha, group, { title: 'Write the report', list: 'work', alert: { kind: 'timer', minutes: 25 } });
    assert.deepEqual(card.alert, { kind: 'timer', minutes: 25 });
    assert.equal(card.activeTimer, null);
    events.length = 0;

    const started = await patchTask(ben, card, { activeTimer: { minutes: 25 } });
    assert.equal(started.activeTimer.userId.name, 'Ben Okafor');
    assert.equal(started.activeTimer.minutes, 25);
    assert.ok(Math.abs(new Date(started.activeTimer.startedAt).getTime() - Date.now()) < 10 * 1000);
    assert.equal(taskEvents()[0].payload.task.activeTimer.userId.name, 'Ben Okafor');

    // Whose timer it is comes from who asked, never from the request.
    const forged = await call(ben, 'PATCH', `/tasks/${card._id}`, {
      activeTimer: { minutes: 25, userId: id(asha), startedAt: '2020-01-01T00:00:00.000Z' },
    });
    assert.equal(ok(forged).task.activeTimer.userId.name, 'Ben Okafor');

    const stopped = await patchTask(ben, card, { activeTimer: null });
    assert.equal(stopped.activeTimer, null);

    await patchTask(ben, card, { activeTimer: { minutes: 25 } });
    const done = await patchTask(ben, card, { status: 'done' });
    assert.equal(done.activeTimer, null);
    examples['PATCH /tasks/:id (activeTimer started)'] = started;
  });

  // ---- Reminders on tasks --------------------------------------------------

  section('Task reminders: who hears it');

  await check('"Only me": private, only my phone, and the task remembers its reminder', async () => {
    const { group, asha, ben } = await makeGroup();
    const rent = await addTask(asha, group, { title: 'Pay the rent', list: 'bill', amount: 18000, dueAt: inHours(3) });
    pushes.length = 0;
    events.length = 0;

    const reminder = await addReminder(asha, group, { task: rent._id, audience: 'me' });
    assert.equal(reminder.audience, 'me');
    assert.equal(reminder.scope, 'me');
    assert.equal(reminder.rings, true);
    assert.deepEqual(syncs('upsert').map((p) => p.to), [[id(asha)]]);
    assert.equal(await Message.countDocuments({ group: group._id, type: 'reminder' }), 0);
    assert.equal((await groupReminders(ben, group)).length, 0);

    const task = await getTask(ben, rent);
    assert.deepEqual(task.alert, { kind: 'reminder', reminderId: reminder._id });
    assert.equal(taskEvents().length, 1);
  });

  await check('"Everyone" is what a reminder with no audience already was', async () => {
    const { group, users, asha } = await makeGroup();
    const rent = await addTask(asha, group, { title: 'Pay the rent', list: 'bill', quiet: true });
    pushes.length = 0;

    const plain = await addReminder(asha, group, { task: rent._id });
    assert.equal(plain.audience, 'everyone');
    assert.equal(plain.scope, 'group');
    assert.deepEqual(syncs('upsert').map((p) => p.to), [ids(users)]);

    // The old way of asking for a private one still works.
    const old = await addReminder(asha, group, { scope: 'me' });
    assert.equal(old.audience, 'me');
  });

  await check('"The assignees": all see it, only they are rung, and it follows the task\'s assignees', async () => {
    const { group, asha, ben, cara } = await makeGroup();
    const chore = await addTask(asha, group, { title: 'Clean the kitchen', list: 'chore', assignees: [id(ben)], quiet: true });
    pushes.length = 0;

    const reminder = await addReminder(asha, group, { task: chore._id, audience: 'assignees', title: 'Clean the kitchen' });
    assert.equal(reminder.audience, 'assignees');
    assert.equal(reminder.scope, 'group');
    // Asha set it and is not doing it.
    assert.equal(reminder.rings, false);
    assert.equal('assignees' in reminder, false);
    assert.deepEqual(syncs('upsert').map((p) => p.to), [[id(ben)]]);

    assert.equal((await groupReminders(ben, group))[0].rings, true);
    assert.equal((await groupReminders(cara, group))[0].rings, false);

    // The backup push at the time goes to the assignee alone.
    await Reminder.updateOne({ _id: reminder._id }, { $set: { remindAt: new Date(Date.now() - 1000) } });
    pushes.length = 0;
    assert.equal(await reminderSweep.sweepOnce(), 1);
    assert.deepEqual(visible().map((p) => p.to), [[id(ben)]]);
    const listed = await Notification.find({ type: 'reminder', title: 'Reminder', group: group._id });
    assert.deepEqual(listed.map((n) => String(n.user)), [id(ben)]);

    // Handed over to Cara: her phone gets the alarm, Ben's drops it.
    await Reminder.updateOne({ _id: reminder._id }, { $set: { remindAt: new Date(Date.now() + HOUR_MS), firedAt: null } });
    pushes.length = 0;
    await patchTask(asha, chore, { assignees: [id(cara)] });
    assert.deepEqual(syncs('upsert', reminder._id).map((p) => p.to), [[id(cara)]]);
    assert.deepEqual(syncs('remove', reminder._id).map((p) => p.to), [[id(ben)]]);
    assert.equal((await groupReminders(cara, group))[0].rings, true);
    assert.equal((await groupReminders(ben, group))[0].rings, false);
  });

  await check('"The assignees" needs a task; with nobody assigned it rings for whoever set it', async () => {
    const { group, asha } = await makeGroup();
    const refused = await call(asha, 'POST', `/groups/${id(group)}/reminders`, {
      title: 'No task',
      remindAt: inHours(3),
      audience: 'assignees',
    });
    assert.equal(refused.status, 400);

    const chore = await addTask(asha, group, { title: 'Water the plants', list: 'chore', quiet: true });
    pushes.length = 0;
    const reminder = await addReminder(asha, group, { task: chore._id, audience: 'assignees' });
    assert.equal(reminder.rings, true);
    assert.deepEqual(syncs('upsert').map((p) => p.to), [[id(asha)]]);
  });

  await check('who it is for can be changed later, by its creator only; an old app\'s edit leaves it alone', async () => {
    const { group, users, asha, ben } = await makeGroup();
    const chore = await addTask(asha, group, { title: 'Bins', list: 'chore', assignees: [id(ben)], quiet: true });
    const reminder = await addReminder(asha, group, { task: chore._id, audience: 'assignees' });

    assert.equal((await call(ben, 'PATCH', `/reminders/${reminder._id}`, { audience: 'everyone' })).status, 403);
    // An app from before audience existed sends the scope back with a rename.
    const renamed = ok(await call(ben, 'PATCH', `/reminders/${reminder._id}`, { title: 'Bins out', scope: 'group' })).reminder;
    assert.equal(renamed.audience, 'assignees');

    pushes.length = 0;
    const widened = ok(await call(asha, 'PATCH', `/reminders/${reminder._id}`, { audience: 'everyone' })).reminder;
    assert.equal(widened.audience, 'everyone');
    assert.deepEqual(syncs('upsert', reminder._id).map((p) => p.to), [ids(users)]);

    const narrowed = ok(await call(asha, 'PATCH', `/reminders/${reminder._id}`, { audience: 'me' })).reminder;
    assert.equal(narrowed.scope, 'me');
    assert.equal(narrowed.audience, 'me');
    assert.equal(await Message.countDocuments({ group: group._id, type: 'reminder' }), 0);
  });

  section('Task reminders: "also ring 1 hour before"');

  await check('one reminder in the lists, two alarms on the phones', async () => {
    const { group, users, asha, ben } = await makeGroup();
    const rent = await addTask(asha, group, { title: 'Pay the rent', list: 'bill', quiet: true });
    pushes.length = 0;

    const at = inHours(3);
    const reminder = await addReminder(asha, group, { task: rent._id, audience: 'everyone', earlyMinutes: 60, remindAt: at });
    assert.equal(reminder.earlyMinutes, 60);
    assert.equal(reminder.earlyOf, null);

    // The group's Reminders tab shows it once.
    assert.equal((await groupReminders(ben, group)).length, 1);
    // What phones arm from has both.
    const mine = await myReminders(ben);
    assert.equal(mine.length, 2);
    const early = mine.find((r) => r.earlyOf);
    assert.equal(early.earlyOf, reminder._id);
    assert.equal(early.title, 'Pay the rent');
    assert.equal(early.subtitle, 'In 1 hour');
    assert.equal(new Date(early.remindAt).getTime(), new Date(at).getTime() - HOUR_MS);
    assert.equal(early.task, rent._id);
    assert.equal(early.rings, true);

    assert.deepEqual(syncs('upsert', reminder._id).map((p) => p.to), [ids(users)]);
    assert.deepEqual(syncs('upsert', early._id).map((p) => p.to), [ids(users)]);
    // One chat card, one "Reminder Set", not two.
    assert.equal(await Message.countDocuments({ group: group._id, type: 'reminder' }), 1);
    assert.equal(visible().length, 1);
    examples['POST /groups/:id/reminders (task, audience, earlyMinutes)'] = reminder;
    examples['GET /reminders (the early ring as phones see it)'] = early;
  });

  await check('the early ring follows its reminder: time, mute, audience; and cannot be edited itself', async () => {
    const { group, asha, ben } = await makeGroup();
    const reminder = await addReminder(asha, group, { earlyMinutes: 60, remindAt: inHours(3) });
    const earlyId = (await myReminders(asha)).find((r) => r.earlyOf)._id;

    const later = inHours(5);
    ok(await call(asha, 'PATCH', `/reminders/${reminder._id}`, { remindAt: later, title: 'Rent!' }));
    let early = (await myReminders(ben)).find((r) => r.earlyOf);
    assert.equal(early._id, earlyId);
    assert.equal(early.title, 'Rent!');
    assert.equal(new Date(early.remindAt).getTime(), new Date(later).getTime() - HOUR_MS);

    // Ben silences it for himself: both rings stop on his phone only.
    pushes.length = 0;
    ok(await call(ben, 'PATCH', `/reminders/${reminder._id}`, { muted: true }));
    assert.equal((await myReminders(ben)).find((r) => r.earlyOf).rings, false);
    assert.equal((await myReminders(asha)).find((r) => r.earlyOf).rings, true);
    assert.deepEqual(syncs('remove', earlyId).map((p) => p.to), [[id(ben)]]);

    const direct = await call(asha, 'PATCH', `/reminders/${earlyId}`, { title: 'Hijack' });
    assert.equal(direct.status, 400);
    assert.equal(direct.body.code, 'EARLY_RING');

    // 30 minutes early instead.
    ok(await call(asha, 'PATCH', `/reminders/${reminder._id}`, { earlyMinutes: 30 }));
    early = (await myReminders(asha)).find((r) => r.earlyOf);
    assert.equal(early.subtitle, 'In 30 min');
    assert.equal(new Date(early.remindAt).getTime(), new Date(later).getTime() - 30 * MINUTE_MS);

    // Switched off: the early ring goes, off the phones too.
    pushes.length = 0;
    const off = ok(await call(asha, 'PATCH', `/reminders/${reminder._id}`, { earlyMinutes: null })).reminder;
    assert.equal(off.earlyMinutes, null);
    assert.equal(await Reminder.countDocuments({ earlyOf: reminder._id }), 0);
    assert.equal(syncs('remove', earlyId).length, 1);
  });

  await check('no early ring is set when its moment has already passed', async () => {
    const { group, asha } = await makeGroup();
    const reminder = await addReminder(asha, group, { earlyMinutes: 60, remindAt: new Date(Date.now() + 30 * MINUTE_MS).toISOString() });
    assert.equal(reminder.earlyMinutes, 60);
    assert.equal(await Reminder.countDocuments({ earlyOf: reminder._id }), 0);
  });

  await check('at the early time the backup push says how long is left', async () => {
    const { group, users, asha, ben, cara } = await makeGroup();
    const reminder = await addReminder(asha, group, { earlyMinutes: 60, remindAt: inHours(3) });
    await Reminder.updateOne({ earlyOf: reminder._id }, { $set: { remindAt: new Date(Date.now() - 1000) } });
    await Notification.deleteMany({});
    pushes.length = 0;

    assert.equal(await reminderSweep.sweepOnce(), 1);
    assert.equal(visible().length, 1);
    assert.deepEqual(visible()[0].to, ids(users));
    assert.equal(visible()[0].message.body, 'Pay the rent · In 1 hour');
    const listed = await Notification.find({ type: 'reminder' });
    assert.equal(listed.length, 3);
    assert.equal(listed[0].body, '"Pay the rent" is due in 1 hour.');
    // The main one has not rung.
    assert.equal((await Reminder.findById(reminder._id)).firedAt, null);
    assert.ok([asha, ben, cara].length);
  });

  await check('deleting only the early ring keeps the reminder and clears earlyMinutes', async () => {
    const { group, asha } = await makeGroup();
    const reminder = await addReminder(asha, group, { earlyMinutes: 60, remindAt: inHours(3) });
    const earlyId = (await myReminders(asha)).find((r) => r.earlyOf)._id;
    ok(await call(asha, 'DELETE', `/reminders/${earlyId}`));
    const left = await myReminders(asha);
    assert.deepEqual(left.map((r) => r._id), [reminder._id]);
    assert.equal(left[0].earlyMinutes, null);
  });

  section('Task reminders: done and deleted tasks');

  await check('marking the task done switches its reminder off: nothing rings, early ring included', async () => {
    const { group, users, asha, ben } = await makeGroup();
    const rent = await addTask(asha, group, { title: 'Pay the rent', list: 'bill', quiet: true });
    const reminder = await addReminder(asha, group, { task: rent._id, earlyMinutes: 60, remindAt: inHours(3) });
    const earlyId = (await myReminders(asha)).find((r) => r.earlyOf)._id;
    pushes.length = 0;
    events.length = 0;

    await patchTask(ben, rent, { status: 'done' });

    const after = await myReminders(ben);
    assert.equal(after.length, 2);
    assert.ok(after.every((r) => r.enabled === false && r.rings === false));
    assert.deepEqual(syncs('remove', reminder._id).map((p) => p.to), [ids(users)]);
    assert.deepEqual(syncs('remove', earlyId).map((p) => p.to), [ids(users)]);
    assert.equal(syncs('upsert').length, 0);
    assert.equal(events.filter((e) => e.event === 'reminder:changed').length, 1);

    // The time comes: the sweep leaves both alone.
    await Reminder.updateMany({ group: group._id }, { $set: { remindAt: new Date(Date.now() - 1000) } });
    pushes.length = 0;
    assert.equal(await reminderSweep.sweepOnce(), 0);
    assert.equal(visible().length, 0);
  });

  await check('reopening the task does not switch the reminder back on; switching it on by hand does', async () => {
    const { group, users, asha } = await makeGroup();
    const rent = await addTask(asha, group, { title: 'Pay the rent', list: 'bill', quiet: true });
    const reminder = await addReminder(asha, group, { task: rent._id, earlyMinutes: 60, remindAt: inHours(3) });
    await patchTask(asha, rent, { status: 'done' });

    const reopened = await patchTask(asha, rent, { status: 'open' });
    assert.deepEqual(reopened.alert, { kind: 'reminder', reminderId: reminder._id });
    assert.ok((await myReminders(asha)).every((r) => r.enabled === false));

    pushes.length = 0;
    ok(await call(asha, 'PATCH', `/reminders/${reminder._id}`, { enabled: true }));
    const again = await myReminders(asha);
    assert.ok(again.every((r) => r.enabled === true && r.rings === true));
    assert.equal(syncs('upsert').length, 2);
    assert.ok(syncs('upsert').every((p) => p.to.join() === ids(users).join()));
  });

  await check('deleting the task deletes its reminder and the early ring', async () => {
    const { group, users, asha } = await makeGroup();
    const rent = await addTask(asha, group, { title: 'Pay the rent', list: 'bill', quiet: true });
    const reminder = await addReminder(asha, group, { task: rent._id, earlyMinutes: 60, remindAt: inHours(3) });
    const earlyId = (await myReminders(asha)).find((r) => r.earlyOf)._id;
    pushes.length = 0;
    events.length = 0;

    ok(await call(asha, 'DELETE', `/tasks/${rent._id}`));
    assert.equal(await Reminder.countDocuments({}), await Reminder.countDocuments({ task: { $ne: rent._id } }));
    assert.equal(await Reminder.countDocuments({ task: rent._id }), 0);
    assert.deepEqual(syncs('remove', reminder._id).map((p) => p.to), [ids(users)]);
    assert.deepEqual(syncs('remove', earlyId).map((p) => p.to), [ids(users)]);
    assert.equal(taskEvents().filter((e) => e.payload.action === 'deleted').length, 1);
  });

  await check('deleting the reminder clears the task\'s alert; a reminder of another task cannot be linked', async () => {
    const { group, asha } = await makeGroup();
    const rent = await addTask(asha, group, { title: 'Pay the rent', list: 'bill', quiet: true });
    const wifi = await addTask(asha, group, { title: 'Wi-Fi', list: 'bill', quiet: true });
    const reminder = await addReminder(asha, group, { task: rent._id });

    const wrong = await call(asha, 'PATCH', `/tasks/${wifi._id}`, { alert: { kind: 'reminder', reminderId: reminder._id } });
    assert.equal(wrong.status, 400);
    // Naming its own reminder again, as the spec's flow does, is fine.
    ok(await call(asha, 'PATCH', `/tasks/${rent._id}`, { alert: { kind: 'reminder', reminderId: reminder._id } }));

    ok(await call(asha, 'DELETE', `/reminders/${reminder._id}`));
    assert.equal((await getTask(asha, rent)).alert, null);
  });

  // ---- My Day --------------------------------------------------------------

  section('My Day');

  await check('today\'s and overdue open tasks from all my groups, mine or nobody\'s, oldest first', async () => {
    const tz = 'Asia/Kolkata';
    const { dayBounds } = require('../src/utils/taskRules');
    const day = dayBounds(tz);
    const noon = new Date(day.start.getTime() + 12 * HOUR_MS);
    const { group: flat, asha, ben } = await makeGroup();
    const trip = await Group.create({ name: 'Goa', groupType: 'trip', lists: ['before_trip', 'packing', 'on_trip'], createdBy: asha._id, admin: asha._id, members: [asha._id, ben._id] });
    const work = await Group.create({ name: 'Studio', groupType: 'work', lists: ['work'], createdBy: asha._id, admin: asha._id, members: [asha._id] });
    const notMine = await Group.create({ name: 'Bens place', groupType: 'home', createdBy: ben._id, admin: ben._id, members: [ben._id] });

    const add = (user, group, body) => addTask(user, group, { quiet: true, ...body });
    await add(asha, flat, { title: 'Rent', list: 'bill', dueAt: noon.toISOString(), assignees: [id(asha)] });
    await add(asha, trip, { title: 'Book flights', list: 'before_trip', dueAt: new Date(noon.getTime() + HOUR_MS).toISOString() });
    await add(asha, work, { title: 'Weekly sync', list: 'work', dueAt: new Date(day.start.getTime()).toISOString() });
    await add(asha, flat, { title: 'Overdue, open', dueAt: new Date(day.start.getTime() - 2 * DAY_MS).toISOString() });
    const overdueDone = await add(asha, flat, { title: 'Overdue, done', dueAt: new Date(day.start.getTime() - DAY_MS).toISOString() });
    await patchTask(asha, overdueDone, { status: 'done' });
    const doneToday = await add(asha, flat, { title: 'Done today', dueAt: new Date(noon.getTime() + 2 * HOUR_MS).toISOString() });
    await patchTask(asha, doneToday, { status: 'done' });
    await add(asha, flat, { title: 'Tomorrow', dueAt: day.end.toISOString() });
    await add(asha, flat, { title: 'No date' });
    await add(asha, flat, { title: 'Bens job', dueAt: noon.toISOString(), assignees: [id(ben)] });
    await add(ben, notMine, { title: 'Not my group', dueAt: noon.toISOString() });

    const res = ok(await call(asha, 'GET', `/tasks/my-day?tz=${encodeURIComponent(tz)}`));
    assert.deepEqual(res.tasks.map((t) => t.title), ['Overdue, open', 'Weekly sync', 'Rent', 'Book flights', 'Done today']);
    assert.deepEqual(res.tasks.map((t) => t.group.name), ['Flat 4B', 'Studio', 'Flat 4B', 'Goa', 'Flat 4B']);
    assert.deepEqual(res.tasks[1].group, { _id: id(work), name: 'Studio', groupType: 'work' });
    assert.equal(res.tasks[2].amount ?? null, null);
    assert.equal(res.tasks[2].assignees[0].name, 'Asha Rao');
    assert.equal(res.day.tz, tz);
    assert.equal(new Date(res.day.start).getTime(), day.start.getTime());

    // Ben: his own job, the unassigned ones in the groups he is in, his own group.
    const bens = ok(await call(ben, 'GET', '/tasks/my-day')).tasks.map((t) => t.title);
    assert.deepEqual([...bens].sort(), ['Bens job', 'Book flights', 'Done today', 'Not my group', 'Overdue, open']);

    // Ticking from My Day is the normal task call, and it shows on the next read.
    const flights = res.tasks.find((t) => t.title === 'Book flights');
    await patchTask(asha, flights, { status: 'done' });
    const after = ok(await call(asha, 'GET', `/tasks/my-day?tz=${encodeURIComponent(tz)}`)).tasks;
    assert.equal(after.find((t) => t.title === 'Book flights').status, 'done');

    examples['GET /tasks/my-day?tz=Asia/Kolkata'] = { tasks: res.tasks.slice(0, 2), day: res.day };
  });

  await check('someone in no group gets an empty day; a strange time zone does not break it', async () => {
    const loner = await makeUser('Dan Lone');
    const res = ok(await call(loner, 'GET', '/tasks/my-day?tz=Mars/Olympus'));
    assert.deepEqual(res.tasks, []);
    assert.equal(res.day.tz, 'Asia/Kolkata');
  });

  // ---- An example of everything, for the app developers ----------------------

  section('Examples');

  await check('one task with every new field, as the API returns it', async () => {
    const { group, asha, ben } = await makeGroup({ groupType: 'work', lists: ['work'], name: 'Studio' });
    const made = await addTask(asha, group, {
      title: 'Ship the December release',
      notes: 'Android and iOS on the same day',
      list: 'work',
      stage: 'doing',
      priority: 'high',
      quantity: '2 builds',
      section: 'release',
      amount: 1500,
      assignees: [id(ben)],
      dueAt: inHours(4),
      subtasks: [{ title: 'Write release notes', done: true }, { title: 'Tag the build' }],
    });
    await addReminder(asha, group, { task: made._id, title: made.title, remindAt: made.dueAt, audience: 'assignees', earlyMinutes: 60 });
    const task = await getTask(asha, made);
    assert.equal(task.alert.kind, 'reminder');
    examples['GET /tasks/:id (every new field)'] = task;
    examples['GET /groups/:id (a Work group)'] = ok(await call(asha, 'GET', `/groups/${id(group)}`)).group;
  });

  // ---- Teardown ------------------------------------------------------------

  section('Clean-up');

  await new Promise((resolve) => server.close(resolve));

  await check(`throwaway database ${dbName} is dropped`, async () => {
    await dropThrowawayDatabase();
    const { databases } = await mongoose.connection.getClient().db('admin').admin().listDatabases();
    assert.equal(databases.some((db) => db.name === dbName), false);
  });
  await mongoose.disconnect();

  if (EXAMPLES_OUT) {
    fs.writeFileSync(EXAMPLES_OUT, `${JSON.stringify(examples, null, 2)}\n`);
    print(`\nExamples written to ${EXAMPLES_OUT}`);
  }

  // ---- Summary -------------------------------------------------------------

  print('');
  const sections = [...new Set(results.map((result) => result.section))];
  for (const name of sections) {
    const inSection = results.filter((result) => result.section === name);
    const passed = inSection.filter((result) => result.ok).length;
    print(`${passed === inSection.length ? 'PASS' : 'FAIL'}  ${name} (${passed}/${inSection.length})`);
  }
  const failed = results.filter((result) => !result.ok).length;
  print(`\nSMOKE tasks: ${results.length - failed} passed, ${failed} failed, ${results.length} cases`);
  return failed;
};

main()
  .then((failed) => process.exit(failed ? 1 : 0))
  .catch(async (err) => {
    console.error(`Smoke test could not run: ${err.message}`);
    await dropThrowawayDatabase().catch(() => {});
    process.exit(1);
  });
