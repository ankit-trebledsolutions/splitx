require('../testkit/safeEnv');

/**
 * The Tasks module's rules, with no database and nothing sent: lists on a
 * group, the new task fields, a board column and "done" following each other,
 * who may claim an item, where "today" starts in a time zone, who a reminder
 * rings for when it is for "the assignees", and when its early ring is due.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);
const Group = require('../src/models/Group');
const Task = require('../src/models/Task');
const Reminder = require('../src/models/Reminder');
const User = require('../src/models/User');
const rules = require('../src/utils/taskRules');
const {
  audienceKind,
  audienceOf,
  ringersOf,
  present,
  wantedAudience,
  earlyLabel,
  earlyTimeFor,
} = require('../src/services/reminder.service');
const sweep = require('../src/services/reminderSweep.service');

const ASHA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const BEN = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const CARA = 'cccccccccccccccccccccccc';
const DAN = 'dddddddddddddddddddddddd';
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const home = (fields = {}) =>
  new Group({ name: 'Flat 4B', groupType: 'home', createdBy: ASHA, members: [ASHA, BEN, CARA], ...fields });

const reminder = ({ group = home(), ...fields } = {}) =>
  new Reminder({
    title: 'Pay the rent',
    remindAt: new Date('2026-12-10T04:30:00.000Z'),
    scope: 'group',
    createdBy: new User({ _id: ASHA, name: 'Asha', email: 'asha@example.test' }),
    group,
    ...fields,
  });

// ---- Groups -----------------------------------------------------------------

test('every group type in the spec is accepted, and nothing else', async () => {
  for (const groupType of ['home', 'trip', 'work', 'event', 'family', 'couple', 'study', 'habits', 'other']) {
    await home({ groupType }).validate();
  }
  await assert.rejects(home({ groupType: 'office' }).validate());
});

test('a group without lists shows the one plain list, also one stored before lists existed', () => {
  assert.deepEqual(home().toJSON().lists, ['todo']);
  assert.deepEqual(home({ lists: [] }).toJSON().lists, ['todo']);
  assert.deepEqual(home({ lists: ['grocery', 'chore', 'bill'] }).toJSON().lists, ['grocery', 'chore', 'bill']);
});

// ---- Task fields ------------------------------------------------------------

test('a task from before lists existed reads as a plain to-do with nothing new set', () => {
  const task = new Task({ group: home()._id, title: 'Book tickets', createdBy: ASHA }).toJSON();
  assert.equal(task.list, 'todo');
  assert.equal(task.stage, null);
  assert.equal(task.claimedBy, null);
  assert.equal(task.amount, null);
  assert.equal(task.alert, null);
  assert.equal(task.activeTimer, null);
  assert.equal(task.quantity, '');
  assert.equal(task.section, '');
});

test('the new fields are kept as sent, and subtasks get an id each', async () => {
  const task = new Task({
    group: home()._id,
    title: 'Onions',
    list: 'grocery',
    quantity: '1 kg',
    section: 'vegetables',
    amount: 60,
    alert: { kind: 'timer', minutes: 25 },
    subtasks: [{ title: 'Red ones' }],
    createdBy: ASHA,
  });
  await task.validate();
  const json = task.toJSON();
  assert.equal(json.list, 'grocery');
  assert.equal(json.quantity, '1 kg');
  assert.equal(json.section, 'vegetables');
  assert.equal(json.amount, 60);
  assert.deepEqual(json.alert, { kind: 'timer', minutes: 25 });
  assert.ok(json.subtasks[0]._id);
  assert.equal(json.subtasks[0].done, false);
});

test('a column that is not on the board is refused', async () => {
  const task = new Task({ group: home()._id, title: 'Sync', stage: 'review', createdBy: ASHA });
  await assert.rejects(task.validate());
});

test('a running timer is shown, one that ended long ago is not', () => {
  const running = new Task({
    group: home()._id,
    title: 'Write the report',
    createdBy: ASHA,
    activeTimer: { userId: BEN, startedAt: new Date(Date.now() - 5 * MINUTE_MS), minutes: 25 },
  });
  assert.equal(String(running.toJSON().activeTimer.userId), BEN);

  const forgotten = new Task({
    group: home()._id,
    title: 'Write the report',
    createdBy: ASHA,
    activeTimer: { userId: BEN, startedAt: new Date(Date.now() - 3 * 60 * MINUTE_MS), minutes: 25 },
  });
  assert.equal(forgotten.toJSON().activeTimer, null);
});

// ---- Board column and status ------------------------------------------------

test('a board column decides the status, and wins over a status sent with it', () => {
  assert.equal(rules.wantedStatus({ stage: 'done' }), 'done');
  assert.equal(rules.wantedStatus({ stage: 'doing' }), 'open');
  assert.equal(rules.wantedStatus({ stage: 'done', status: 'open' }), 'done');
  assert.equal(rules.wantedStatus({ status: 'done' }), 'done');
  assert.equal(rules.wantedStatus({ title: 'New name' }), undefined);
  assert.equal(rules.wantedStatus({ stage: null, status: 'done' }), 'done');
});

test('ticking a work card moves it to Done, reopening puts it back in To do', () => {
  assert.equal(rules.stageFor({ stage: 'doing' }, { status: 'done' }, 'done'), 'done');
  assert.equal(rules.stageFor({ stage: 'done' }, { status: 'open' }, 'open'), 'todo');
  assert.equal(rules.stageFor({ stage: 'doing' }, { title: 'New name' }, 'open'), 'doing');
  assert.equal(rules.stageFor({ stage: 'todo' }, { stage: 'doing' }, 'open'), 'doing');
});

test('a task that is on no board stays off it when ticked', () => {
  assert.equal(rules.stageFor({ stage: null }, { status: 'done' }, 'done'), null);
  assert.equal(rules.stageFor({}, { status: 'done' }, 'done'), null);
});

test('new work cards start in To do, other lists start off the board', () => {
  assert.equal(rules.firstStage({ list: 'work' }), 'todo');
  assert.equal(rules.firstStage({ list: 'work', stage: 'doing' }), 'doing');
  assert.equal(rules.firstStage({ list: 'grocery' }), null);
  assert.equal(rules.firstStage({ list: 'todo' }), null);
});

test('groceries and packing stay out of the chat, the other lists do not', () => {
  assert.equal(rules.isQuietList('grocery'), true);
  assert.equal(rules.isQuietList('packing'), true);
  for (const list of ['todo', 'chore', 'bill', 'work', 'before_trip', undefined]) {
    assert.equal(rules.isQuietList(list), false, String(list));
  }
});

// ---- "I'll bring it" --------------------------------------------------------

test('anyone may claim a free item, but only for themselves', () => {
  const free = { claimedBy: null, createdBy: ASHA };
  assert.equal(rules.claimProblem({ task: free, wanted: BEN, userId: BEN, adminId: ASHA }), null);
  assert.equal(rules.claimProblem({ task: free, wanted: CARA, userId: BEN, adminId: ASHA }), 'NOT_SELF');
});

test('an item someone is bringing cannot be taken over', () => {
  const taken = { claimedBy: BEN, createdBy: ASHA };
  assert.equal(rules.claimProblem({ task: taken, wanted: CARA, userId: CARA, adminId: ASHA }), 'TAKEN');
  // Claiming what is already yours changes nothing and is fine.
  assert.equal(rules.claimProblem({ task: taken, wanted: BEN, userId: BEN, adminId: ASHA }), null);
});

test('a claim is given back by the claimer, the task creator or the admin, nobody else', () => {
  const taken = { claimedBy: BEN, createdBy: CARA };
  for (const userId of [BEN, CARA, ASHA]) {
    assert.equal(rules.claimProblem({ task: taken, wanted: null, userId, adminId: ASHA }), null, userId);
  }
  assert.equal(rules.claimProblem({ task: taken, wanted: null, userId: DAN, adminId: ASHA }), 'NOT_YOURS');
  // Nothing to give back: allowed, so a double tap is not an error.
  assert.equal(rules.claimProblem({ task: { claimedBy: null, createdBy: CARA }, wanted: null, userId: DAN }), null);
});

// ---- My Day -----------------------------------------------------------------

test('today in India starts at 18:30 UTC the evening before', () => {
  const day = rules.dayBounds('Asia/Kolkata', new Date('2026-12-03T12:00:00.000Z'));
  assert.equal(day.start.toISOString(), '2026-12-02T18:30:00.000Z');
  assert.equal(day.end.toISOString(), '2026-12-03T18:30:00.000Z');
});

test('late in the evening in India it is already tomorrow in UTC, and still today there', () => {
  // 01:00 on the 4th in India.
  const day = rules.dayBounds('Asia/Kolkata', new Date('2026-12-03T19:30:00.000Z'));
  assert.equal(day.start.toISOString(), '2026-12-03T18:30:00.000Z');
});

test('a day with a clock change is as long as it really is', () => {
  // New York went back an hour on 1 Nov 2026: that day has 25 hours.
  const day = rules.dayBounds('America/New_York', new Date('2026-11-01T15:00:00.000Z'));
  assert.equal(day.start.toISOString(), '2026-11-01T04:00:00.000Z');
  assert.equal(day.end.toISOString(), '2026-11-02T05:00:00.000Z');
});

test('an unknown or missing time zone falls back to India', () => {
  const now = new Date('2026-12-03T12:00:00.000Z');
  for (const tz of [undefined, '', 'Mars/Olympus', 42]) {
    const day = rules.dayBounds(tz, now);
    assert.equal(day.tz, 'Asia/Kolkata');
    assert.equal(day.start.toISOString(), '2026-12-02T18:30:00.000Z');
  }
});

// ---- Who a reminder is for --------------------------------------------------

test('scope and audience always agree once a reminder is saved', async () => {
  const mine = reminder({ scope: 'me', audience: 'everyone' });
  await mine.validate();
  assert.equal(mine.audience, 'me');

  const shared = reminder({ scope: 'group', audience: 'me' });
  await shared.validate();
  assert.equal(shared.audience, 'everyone');

  const assigned = reminder({ scope: 'group', audience: 'assignees' });
  await assigned.validate();
  assert.equal(assigned.audience, 'assignees');

  const personal = reminder({ group: null, audience: 'assignees' });
  await personal.validate();
  assert.equal(personal.scope, 'me');
  assert.equal(personal.audience, 'me');
});

test('a reminder from before audience existed is for everyone, or for its creator if private', () => {
  assert.equal(audienceKind(reminder()), 'everyone');
  assert.equal(audienceKind(reminder({ scope: 'me' })), 'me');
});

test('"the assignees" hear it, the rest of the group only see it', () => {
  const assigned = reminder({ audience: 'assignees', assignees: [BEN, CARA] });
  assert.deepEqual(audienceOf(assigned), [BEN, CARA]);
  assert.deepEqual(ringersOf(assigned), [BEN, CARA]);
  assert.equal(present(assigned, BEN).rings, true);
  // Asha set it but is not doing the task.
  assert.equal(present(assigned, ASHA).rings, false);
  assert.equal(present(assigned, ASHA).audience, 'assignees');
});

test('an assignee who left the group is not rung, and with nobody assigned it rings for whoever set it', () => {
  assert.deepEqual(audienceOf(reminder({ audience: 'assignees', assignees: [BEN, DAN] })), [BEN]);
  assert.deepEqual(audienceOf(reminder({ audience: 'assignees', assignees: [] })), [ASHA]);
  assert.deepEqual(audienceOf(reminder({ audience: 'assignees', assignees: [DAN] })), [ASHA]);
});

test('an assignee who muted the reminder is still not rung', () => {
  const assigned = reminder({ audience: 'assignees', assignees: [BEN, CARA], mutedBy: [CARA] });
  assert.deepEqual(ringersOf(assigned), [BEN]);
});

test('what a person is shown says who it is for and how early it also rings, not who else is on it', () => {
  const shown = present(reminder({ audience: 'assignees', assignees: [BEN], earlyMinutes: 60 }), BEN);
  assert.equal(shown.audience, 'assignees');
  assert.equal(shown.earlyMinutes, 60);
  assert.equal(shown.earlyOf, null);
  assert.equal('assignees' in shown, false);
  assert.equal('mutedBy' in shown, false);

  const plain = present(reminder(), BEN);
  assert.equal(plain.audience, 'everyone');
  assert.equal(plain.earlyMinutes, null);
});

test('an app that only knows scope still gets what it asked for', () => {
  assert.deepEqual(wantedAudience({ scope: 'me' }), { scope: 'me', audience: 'me' });
  assert.deepEqual(wantedAudience({ scope: 'group' }), { scope: 'group', audience: 'everyone' });
  assert.deepEqual(wantedAudience({ audience: 'assignees' }), { scope: 'group', audience: 'assignees' });
  assert.deepEqual(wantedAudience({ audience: 'me', scope: 'group' }), { scope: 'me', audience: 'me' });
  assert.equal(wantedAudience({ title: 'New name' }), null);
});

// ---- "Also ring 1 hour before" ----------------------------------------------

test('the early ring is that many minutes before the reminder', () => {
  const at = new Date('2026-12-10T04:30:00.000Z');
  const now = new Date('2026-12-09T00:00:00.000Z');
  assert.equal(
    earlyTimeFor(reminder({ remindAt: at, earlyMinutes: 60 }), now).toISOString(),
    '2026-12-10T03:30:00.000Z'
  );
  assert.equal(earlyTimeFor(reminder({ remindAt: at }), now), null);
});

test('there is no early ring when its moment has already passed', () => {
  // Due in 30 minutes, "1 hour before" was half an hour ago.
  const now = new Date('2026-12-10T04:00:00.000Z');
  const soon = reminder({ remindAt: new Date(now.getTime() + 30 * MINUTE_MS), earlyMinutes: 60 });
  assert.equal(earlyTimeFor(soon, now), null);
});

test('a weekly reminder whose early ring has passed gets next week\'s', () => {
  const now = new Date('2026-12-10T04:00:00.000Z');
  const weekly = reminder({
    remindAt: new Date(now.getTime() + 30 * MINUTE_MS),
    earlyMinutes: 60,
    repeatWeekly: true,
  });
  const next = earlyTimeFor(weekly, now);
  assert.equal(next.getTime(), now.getTime() - 30 * MINUTE_MS + 7 * DAY_MS);
});

test('how early is said in words', () => {
  assert.equal(earlyLabel(60), '1 hour');
  assert.equal(earlyLabel(120), '2 hours');
  assert.equal(earlyLabel(45), '45 min');
  assert.equal(earlyLabel(90), '1 h 30 min');
});

test('the early ring says how long is left, the main one that it is due now', () => {
  const main = reminder();
  assert.deepEqual(sweep.wording(main), { listed: '"Pay the rent" is due now.', pushed: 'Pay the rent' });

  const early = reminder({ earlyOf: main._id, subtitle: 'In 1 hour' });
  assert.deepEqual(sweep.wording(early), {
    listed: '"Pay the rent" is due in 1 hour.',
    pushed: 'Pay the rent · In 1 hour',
  });
});
