/**
 * Promo demo data for three real accounts (Kashish, Rishabh, Rajeev): groups of
 * every kind with expenses, settle-ups, tasks, reminders, trip itineraries and
 * a group chat, written through the server's own services so balances, chat
 * cards and invite codes come out exactly as the app makes them.
 *
 *   node scripts/promo-seed/seed.js           dry run: checks and prints, writes nothing
 *   node scripts/promo-seed/seed.js --apply   writes to the database in backend/.env
 *
 * Quiet: no pushes, emails, in-app notifications, alarm syncs or socket events
 * (see quiet.js). Every id written is kept in the manifest file, which
 * cleanup.js reads; each group also carries seedTag "promo-2026-12".
 *
 * Content lives in content/*.js. Times there are India time (IST), written
 * "MM-DD HH:MM"; months from June on are 2026, earlier ones 2027.
 */
const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const quiet = require('./quiet');

quiet.install();

const mongoose = require('mongoose');
const User = require('../../src/models/User');
const Group = require('../../src/models/Group');
const Expense = require('../../src/models/Expense');
const Payment = require('../../src/models/Payment');
const Task = require('../../src/models/Task');
const Reminder = require('../../src/models/Reminder');
const Message = require('../../src/models/Message');
const ItineraryDay = require('../../src/models/ItineraryDay');
const groupService = require('../../src/services/group.service');
const expenseService = require('../../src/services/expense.service');
const taskService = require('../../src/services/task.service');
const reminderService = require('../../src/services/reminder.service');
const itineraryService = require('../../src/services/itinerary.service');
const messageService = require('../../src/services/message.service');
const regions = require('../../src/services/regions.service');
const { CATEGORIES } = require('../../src/utils/spendingRules');
const { TIME_12H } = require('../../src/utils/itineraryTime');

const TAG = 'promo-2026-12';
const APPLY = process.argv.includes('--apply');
const VERBOSE = process.argv.includes('--verbose');
const MANIFEST =
  process.env.PROMO_MANIFEST || path.join('C:/Users/anand/Daizo-backups', `${TAG}-manifest.json`);
const CONCURRENCY = 4;

const ACCOUNTS = {
  kas: 'kashishjamwalwork@gmail.com',
  ris: 'RISHABHGOGIA95@gmail.com',
  raj: 'RAJEEV@gmail.com',
};
const WHO = Object.keys(ACCOUNTS);

// --content=home,work loads only those files (for checking one file); --offline
// then checks the content without touching any database.
const OFFLINE = process.argv.includes('--offline');
const CONTENT_ARG = process.argv.find((a) => a.startsWith('--content='));
const CONTENT_FILES = CONTENT_ARG
  ? CONTENT_ARG.slice('--content='.length).split(',')
  : ['trips', 'home', 'work', 'family', 'event', 'study', 'habits', 'other'];
const GROUPS = CONTENT_FILES.flatMap((file) => require(`./content/${file}`));

// ---- Time -------------------------------------------------------------------

const IST = '+05:30';
// "11-20 19:45" -> that moment in India. Months from June on are 2026.
const at = (stamp) => {
  const match = /^(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(stamp);
  if (!match) throw new Error(`Bad time "${stamp}" (want "MM-DD HH:MM")`);
  const [, mm, dd, hh, mi] = match;
  const year = Number(mm) >= 6 ? 2026 : 2027;
  return new Date(`${year}-${mm}-${dd}T${hh}:${mi}:00${IST}`);
};
// "2026-11-13" -> noon that day in India, how the app stores trip days.
const noonOf = (day) => new Date(`${day}T12:00:00${IST}`);
const istHour = (date) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const h = Number(parts.find((p) => p.type === 'hour').value);
  const m = Number(parts.find((p) => p.type === 'minute').value);
  return h + m / 60;
};
const fmt = (date) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
const DAY_MS = 24 * 60 * 60 * 1000;

// ---- Turning a group's story into ordered steps ------------------------------

/**
 * Timeline entries (arrays, to keep the content files short):
 *   [time, 'm', who, text, { id, re }]                      chat message (re: id of the message it answers)
 *   [time, 'x', who, description, amount, category, { split, among }]   expense paid and added by `who`
 *   [time, 'p', from, to, amount]                           settle-up payment, recorded by `from`
 *   [time, 't', who, title, { id, list, section, qty, assign, due, priority, stage, notes, claim, done }]
 *         claim: [who, time] ("I'll do it"), done: [who, time]. A done task with no
 *         claim is claimed by whoever finishes it, part way between the two.
 *   [time, 'r', who, title, remindAt, { sub, icon, task }]  reminder set at `time`, ringing at `remindAt`
 */
const buildSteps = (spec) => {
  const steps = [];
  const push = (when, kind, data) => steps.push({ when, kind, data, order: steps.length });
  for (const entry of spec.timeline) {
    const [stamp, kind, ...rest] = entry;
    const when = at(stamp);
    if (kind === 'm') {
      const [who, text, opts = {}] = rest;
      push(when, 'message', { who, text, id: opts.id, re: opts.re });
    } else if (kind === 'x') {
      const [who, description, amount, category, opts = {}] = rest;
      push(when, 'expense', { who, description, amount, category, split: opts.split, among: opts.among });
    } else if (kind === 'p') {
      const [from, to, amount] = rest;
      push(when, 'payment', { from, to, amount });
    } else if (kind === 't') {
      const [who, title, opts = {}] = rest;
      const id = opts.id ?? `task-${steps.length}`;
      push(when, 'task', { who, title, id, opts });
      let claim = opts.claim ? { who: opts.claim[0], when: at(opts.claim[1]) } : null;
      const done = opts.done ? { who: opts.done[0], when: at(opts.done[1]) } : null;
      if (done && !claim) {
        claim = { who: done.who, when: new Date(when.getTime() + (done.when - when) * 0.4) };
      }
      if (claim) push(claim.when, 'claim', { id, who: claim.who, title });
      if (done) push(done.when, 'done', { id, who: done.who, title, list: opts.list });
    } else if (kind === 'r') {
      const [who, title, remindAt, opts = {}] = rest;
      push(when, 'reminder', { who, title, remindAt: at(remindAt), sub: opts.sub, icon: opts.icon, task: opts.task });
    } else {
      throw new Error(`${spec.name}: unknown entry kind "${kind}"`);
    }
  }
  if (spec.trip) {
    const { itineraryBy, itineraryAt } = spec.trip;
    spec.itinerary.forEach((day, i) => {
      push(new Date(at(itineraryAt).getTime() + i * 2 * 60 * 1000), 'day', { who: itineraryBy, index: i });
    });
  }
  steps.sort((a, b) => a.when - b.when || a.order - b.order);
  return steps;
};

// ---- Checks ---------------------------------------------------------------------

const round2 = (n) => Math.round(n * 100) / 100;

const splitsOf = (step) => {
  if (step.split) return Object.entries(step.split).map(([who, amount]) => ({ who, amount }));
  const among = step.among ?? WHO;
  const share = Math.floor((step.amount / among.length) * 100) / 100;
  const splits = among.map((who) => ({ who, amount: share }));
  splits[0].amount = round2(splits[0].amount + (step.amount - share * among.length));
  return splits;
};

const check = (spec, steps, now) => {
  const problems = [];
  const warn = (text) => problems.push(`${spec.name}: ${text}`);
  const count = (kind) => steps.filter((s) => s.kind === kind).length;

  if (!Group.GROUP_TYPES.includes(spec.type)) warn(`type "${spec.type}" is not one the server accepts`);
  if (spec.name.length > 80) warn('name longer than 80');
  if ((spec.description ?? '').length > 300) warn('description longer than 300');

  const counts = { expense: count('expense'), task: count('task'), reminder: count('reminder'), message: count('message') };
  if (counts.expense < 8 || counts.expense > 15) warn(`${counts.expense} expenses (want 8 to 15)`);
  if (counts.task < 6 || counts.task > 10) warn(`${counts.task} tasks (want 6 to 10)`);
  if (counts.reminder < 1 || counts.reminder > 2) warn(`${counts.reminder} reminders (want 1 or 2)`);
  if (counts.message < 25 || counts.message > 40) warn(`${counts.message} chat messages (want 25 to 40)`);
  const payments = count('payment');
  if (payments < 1 || payments > 2) warn(`${payments} settle-ups (want 1 or 2)`);

  const ids = new Set();
  const owes = new Map(); // "a>b" -> what a owes b
  const owe = (a, b, amount) => owes.set(`${a}>${b}`, round2((owes.get(`${a}>${b}`) ?? 0) + amount));
  const textIds = new Set();
  const taskIds = new Set();
  const claimed = new Set();
  const doneTasks = new Map();

  for (const step of steps) {
    const d = step.data;
    if (step.kind !== 'reminder' && step.when > new Date(now.getTime() - 5 * 60 * 1000)) {
      warn(`${step.kind} at ${fmt(step.when)} is not in the past`);
    }
    for (const who of [d.who, d.from, d.to].filter(Boolean)) {
      if (!WHO.includes(who)) warn(`unknown person "${who}"`);
    }
    if (step.kind === 'message') {
      if (!d.text || d.text.length > 2000) warn(`bad message text "${d.text}"`);
      if (d.re && !textIds.has(d.re)) warn(`reply to "${d.re}" comes before that message`);
      if (d.id) {
        if (ids.has(d.id)) warn(`id "${d.id}" used twice`);
        ids.add(d.id);
        textIds.add(d.id);
      }
    } else if (step.kind === 'expense') {
      if (!CATEGORIES.includes(d.category)) warn(`category "${d.category}" is not one of ${CATEGORIES.join(', ')}`);
      if (!(d.amount > 0)) warn(`expense "${d.description}" has no amount`);
      const splits = splitsOf(d);
      const total = round2(splits.reduce((sum, s) => sum + s.amount, 0));
      if (Math.abs(total - d.amount) >= 0.01) warn(`"${d.description}": splits add up to ${total}, not ${d.amount}`);
      for (const s of splits) if (s.who !== d.who) owe(s.who, d.who, s.amount);
    } else if (step.kind === 'payment') {
      const net = round2((owes.get(`${d.from}>${d.to}`) ?? 0) - (owes.get(`${d.to}>${d.from}`) ?? 0));
      if (d.amount > net + 0.01) warn(`${d.from} pays ${d.to} ₹${d.amount} but owes only ₹${net} by then`);
      owe(d.to, d.from, d.amount);
    } else if (step.kind === 'task') {
      if (taskIds.has(d.id)) warn(`task id "${d.id}" used twice`);
      taskIds.add(d.id);
      const lists = spec.lists ?? ['todo'];
      if (!lists.includes(d.opts.list ?? 'todo')) warn(`task "${d.title}" is on list "${d.opts.list ?? 'todo'}", not one of ${lists}`);
      if (d.opts.stage && (d.opts.list ?? 'todo') !== 'work') warn(`task "${d.title}" has a stage but is not on the work board`);
    } else if (step.kind === 'claim' || step.kind === 'done') {
      if (!taskIds.has(d.id)) warn(`${step.kind} of "${d.title}" comes before the task`);
      if (step.kind === 'claim') claimed.add(d.id);
      if (step.kind === 'done' && !claimed.has(d.id)) warn(`"${d.title}" is done before it is claimed`);
      if (step.kind === 'done') doneTasks.set(d.id, d.who);
    } else if (step.kind === 'reminder') {
      const { remindAt } = d;
      if (remindAt < new Date(now.getTime() + 2 * 60 * 60 * 1000)) warn(`reminder "${d.title}" at ${fmt(remindAt)} is less than 2 hours away`);
      const hour = istHour(remindAt);
      if (hour < 9 || hour > 21) warn(`reminder "${d.title}" at ${fmt(remindAt)} is outside 9 am to 9 pm`);
      if (step.when > now) warn(`reminder "${d.title}" is set in the future`);
      if (d.task && !taskIds.has(d.task)) warn(`reminder "${d.title}" is on task "${d.task}" made after it`);
    }
  }

  if (spec.trip) {
    const { start, days, destination } = spec.trip;
    try {
      regions.resolve(destination);
    } catch (err) {
      warn(`destination ${JSON.stringify(destination)}: ${err.message}`);
    }
    if (spec.itinerary?.length !== days) warn(`${spec.itinerary?.length} itinerary days for a ${days}-day trip`);
    for (const [i, day] of (spec.itinerary ?? []).entries()) {
      if (day.activities.length < 3 || day.activities.length > 5) warn(`day ${i + 1} has ${day.activities.length} activities`);
      for (const [time, title] of day.activities) {
        if (!TIME_12H.test(time)) warn(`day ${i + 1} "${title}": time "${time}" is not like "9:30 AM"`);
      }
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) warn(`trip start "${start}" is not YYYY-MM-DD`);
  } else if (spec.itinerary) {
    warn('only trips have an itinerary');
  }
  return { problems, counts: { ...counts, payments, days: spec.itinerary?.length ?? 0, done: doneTasks.size } };
};

// ---- Writing one group --------------------------------------------------------

const raw = (Model) => Model.collection;
const setTimes = (Model, ids, when, extra = {}) =>
  ids.length
    ? raw(Model).updateMany({ _id: { $in: ids } }, { $set: { createdAt: when, updatedAt: when, ...extra } })
    : null;

const seedGroup = async (spec, users, manifestGroup) => {
  const id = (who) => users[who]._id;
  const steps = buildSteps(spec);
  const first = steps[0].when;
  const record = (kind, value) => {
    manifestGroup[kind] = manifestGroup[kind] ?? [];
    manifestGroup[kind].push(String(value));
  };

  // The group, made by Kashish, with the other two added by Kashish.
  const trip = spec.trip
    ? {
        totalDays: spec.trip.days,
        startDate: noonOf(spec.trip.start),
        destination: spec.trip.destination,
      }
    : {};
  const group = await groupService.createGroup(id('kas'), {
    name: spec.name,
    description: spec.description,
    groupType: spec.type,
    lists: spec.lists,
    ...trip,
  });
  const groupId = group._id;
  manifestGroup.group = String(groupId);
  manifestGroup.name = spec.name;
  await raw(Group).updateOne({ _id: groupId }, { $set: { seedTag: TAG } });
  for (const who of ['ris', 'raj']) {
    // eslint-disable-next-line no-await-in-loop
    await groupService.addMemberToGroup(groupId, id(who), { addedBy: users.kas });
  }
  const createdAt = new Date(first.getTime() - 2 * 60 * 60 * 1000);

  // Everything a call wrote into the chat: the cards and system lines it
  // posted. Earlier ones are already moved into the past, so "since the call
  // started" is exactly this call's.
  const newMessages = async (since) =>
    Message.find({ group: groupId, createdAt: { $gte: since } }).select('_id').lean();

  const tasks = new Map();
  const texts = new Map();
  let previous = null;
  let sameMinute = 0;

  for (const step of steps) {
    // Steps at the same minute keep their order, a second apart.
    sameMinute = previous && previous.getTime() === step.when.getTime() ? sameMinute + 1 : 0;
    previous = step.when;
    const when = new Date(step.when.getTime() + sameMinute * 1000);
    const d = step.data;
    const since = new Date();
    if (step.kind === 'message') {
      // eslint-disable-next-line no-await-in-loop
      const message = await messageService.sendMessage(id(d.who), groupId, d.text, d.re ? texts.get(d.re) : undefined);
      if (d.id) texts.set(d.id, message._id);
      record('messages', message._id);
    } else if (step.kind === 'expense') {
      const splits = splitsOf(d);
      // eslint-disable-next-line no-await-in-loop
      const expense = await expenseService.createExpense(id(d.who), groupId, {
        description: d.description,
        amount: d.amount,
        paidBy: String(id(d.who)),
        category: d.category,
        date: when,
        ...(d.split
          ? { splitType: 'exact', splits: splits.map((s) => ({ user: String(id(s.who)), amount: s.amount })) }
          : { splitType: 'equal', participants: splits.map((s) => String(id(s.who))) }),
      });
      // eslint-disable-next-line no-await-in-loop
      await setTimes(Expense, [expense._id], when);
      record('expenses', expense._id);
    } else if (step.kind === 'payment') {
      // eslint-disable-next-line no-await-in-loop
      await groupService.recordPayment(groupId, id(d.from), { from: String(id(d.from)), to: String(id(d.to)), amount: d.amount });
      // eslint-disable-next-line no-await-in-loop
      const made = await Payment.find({ group: groupId, createdAt: { $gte: since } }).select('_id').lean();
      // eslint-disable-next-line no-await-in-loop
      await setTimes(Payment, made.map((p) => p._id), when);
      made.forEach((p) => record('payments', p._id));
      // Squaring the group closes its payments and settles its shares "now".
      // eslint-disable-next-line no-await-in-loop
      await raw(Payment).updateMany({ group: groupId, closedAt: { $gte: since } }, { $set: { closedAt: when } });
      // eslint-disable-next-line no-await-in-loop
      await raw(Expense).updateMany(
        { group: groupId, 'splits.settledAt': { $gte: since } },
        { $set: { 'splits.$[s].settledAt': when } },
        { arrayFilters: [{ 's.settledAt': { $gte: since } }] }
      );
    } else if (step.kind === 'task') {
      const o = d.opts;
      // eslint-disable-next-line no-await-in-loop
      const task = await taskService.createTask(id(d.who), groupId, {
        title: d.title,
        notes: o.notes ?? '',
        priority: o.priority ?? 'med',
        assignees: (o.assign ?? []).map((who) => String(id(who))),
        dueAt: o.due ? at(o.due) : null,
        list: o.list ?? 'todo',
        quantity: o.qty ?? '',
        section: o.section ?? '',
        ...(o.stage ? { stage: o.stage } : {}),
        ...(o.amount ? { amount: o.amount } : {}),
      });
      tasks.set(d.id, task._id);
      // eslint-disable-next-line no-await-in-loop
      await setTimes(Task, [task._id], when);
      record('tasks', task._id);
    } else if (step.kind === 'claim') {
      // eslint-disable-next-line no-await-in-loop
      await taskService.updateTask(tasks.get(d.id), id(d.who), { claimedBy: String(id(d.who)) });
      // eslint-disable-next-line no-await-in-loop
      await raw(Task).updateOne({ _id: tasks.get(d.id) }, { $set: { claimedAt: when, updatedAt: when } });
    } else if (step.kind === 'done') {
      const done = d.list === 'work' ? { stage: 'done' } : { status: 'done' };
      // eslint-disable-next-line no-await-in-loop
      await taskService.updateTask(tasks.get(d.id), id(d.who), done, { tz: 'Asia/Kolkata' });
      // eslint-disable-next-line no-await-in-loop
      await raw(Task).updateOne({ _id: tasks.get(d.id) }, { $set: { completedAt: when, updatedAt: when } });
    } else if (step.kind === 'reminder') {
      // eslint-disable-next-line no-await-in-loop
      await reminderService.createReminder(
        id(d.who),
        groupId,
        {
          title: d.title,
          subtitle: d.sub ?? '',
          remindAt: d.remindAt,
          icon: d.icon ?? 'alarm-outline',
          ...(d.task ? { task: String(tasks.get(d.task)) } : {}),
        },
        { tz: 'Asia/Kolkata' }
      );
      // eslint-disable-next-line no-await-in-loop
      const made = await Reminder.find({ group: groupId, createdAt: { $gte: since } }).select('_id').lean();
      // eslint-disable-next-line no-await-in-loop
      await setTimes(Reminder, made.map((r) => r._id), when);
      made.forEach((r) => record('reminders', r._id));
    } else if (step.kind === 'day') {
      const day = spec.itinerary[d.index];
      // eslint-disable-next-line no-await-in-loop
      const made = await itineraryService.createDay(id(d.who), groupId, {
        dayNumber: d.index + 1,
        title: day.title,
        date: new Date(noonOf(spec.trip.start).getTime() + d.index * DAY_MS),
        activities: day.activities.map(([time, title, location = '', icon = 'location-outline', note = '']) => ({
          time,
          title,
          location,
          icon,
          note,
        })),
      });
      // eslint-disable-next-line no-await-in-loop
      await setTimes(ItineraryDay, [made._id], when);
      record('itineraryDays', made._id);
    }
    // eslint-disable-next-line no-await-in-loop
    const posted = await newMessages(since);
    // eslint-disable-next-line no-await-in-loop
    await setTimes(Message, posted.map((m) => m._id), when);
    posted.forEach((m) => record('messages', m._id));
  }

  // Read by all three, except the last few chat lines of some groups, which
  // stay unread for everyone but their sender (unread badges in the app).
  const everyone = WHO.map(id);
  await Message.updateMany({ group: groupId }, { $addToSet: { readBy: { $each: everyone } } }, { timestamps: false });
  if (spec.unread) {
    const last = await Message.find({ group: groupId, type: 'text' }).sort({ createdAt: -1 }).limit(spec.unread).lean();
    for (const message of last) {
      // eslint-disable-next-line no-await-in-loop
      await raw(Message).updateOne({ _id: message._id }, { $set: { readBy: [message.sender] } });
    }
  }

  const lastAt = steps.filter((s) => s.kind !== 'reminder').reduce((latest, s) => (s.when > latest ? s.when : latest), first);
  await raw(Group).updateOne({ _id: groupId }, { $set: { createdAt, updatedAt: lastAt } });
  manifestGroup.done = true;
  return groupId;
};

// ---- Main -----------------------------------------------------------------------

const lookUpUsers = async () => {
  const users = {};
  for (const [who, email] of Object.entries(ACCOUNTS)) {
    const pattern = new RegExp(`^${email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    // eslint-disable-next-line no-await-in-loop
    const found = await User.find({ email: pattern }).select('name email username isActive').lean();
    if (found.length !== 1) throw new Error(`${email}: ${found.length} accounts found, want exactly 1`);
    users[who] = found[0];
  }
  return users;
};

const runLimited = async (items, limit, fn) => {
  const results = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      // eslint-disable-next-line no-await-in-loop
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: limit }, worker));
  return results;
};

const main = async () => {
  const now = new Date();
  if (APPLY && OFFLINE) throw new Error('--apply cannot be used with --offline');
  console.log(`${APPLY ? 'REAL RUN' : 'DRY RUN (nothing is written)'} — ${now.toISOString()}`);
  let users = {};
  let existing = 0;
  let seededNames = new Set();
  if (!OFFLINE) {
    await mongoose.connect(process.env.MONGODB_URI);
    console.log(`Database: ${mongoose.connection.db.databaseName} on ${mongoose.connection.host}`);
    users = await lookUpUsers();
    for (const [who, user] of Object.entries(users)) console.log(`  ${who}: ${user.name} <${user.email}> ${user._id}`);
    existing = await Group.collection.countDocuments({ seedTag: TAG });
    seededNames = new Set(
      (await Group.collection.find({ seedTag: TAG }).project({ name: 1 }).toArray()).map((g) => g.name)
    );
  }
  const types = new Set(GROUPS.map((g) => g.type));
  const plans = GROUPS.map((spec) => {
    const steps = buildSteps(spec);
    return { spec, steps, ...check(spec, steps, now) };
  });
  const problems = plans.flatMap((p) => p.problems);
  const names = GROUPS.map((g) => g.name);
  names.filter((n, i) => names.indexOf(n) !== i).forEach((n) => problems.push(`group name "${n}" used twice`));

  console.log('\nGroup                               Type     Exp  Pay  Tasks(done)  Rem  Msgs  Days  From → to');
  for (const { spec, steps, counts } of plans) {
    const past = steps.filter((s) => s.kind !== 'reminder');
    console.log(
      `${spec.name.padEnd(36)}${spec.type.padEnd(9)}${String(counts.expense).padStart(3)}${String(counts.payments).padStart(5)}` +
        `${`${counts.task}(${counts.done})`.padStart(10)}${String(counts.reminder).padStart(6)}${String(counts.message).padStart(6)}` +
        `${String(counts.days).padStart(6)}  ${fmt(past[0].when)} → ${fmt(past[past.length - 1].when)}`
    );
    if (VERBOSE) {
      for (const s of steps) {
        const d = s.data;
        const line =
          s.kind === 'message'
            ? `${d.who}: ${d.text}${d.re ? `  (reply to ${d.re})` : ''}`
            : s.kind === 'expense'
              ? `EXPENSE ${d.description} ₹${d.amount} [${d.category}] paid by ${d.who}${d.split ? ` split ${JSON.stringify(d.split)}` : ''}`
              : s.kind === 'payment'
                ? `SETTLE ${d.from} → ${d.to} ₹${d.amount}`
                : s.kind === 'reminder'
                  ? `REMINDER "${d.title}" rings ${fmt(d.remindAt)}`
                  : s.kind === 'day'
                    ? `ITINERARY day ${d.index + 1}: ${spec.itinerary[d.index].title}`
                    : `${s.kind.toUpperCase()} ${d.title ?? ''} (${d.who})`;
        console.log(`    ${fmt(s.when)}  ${line}`);
      }
    }
  }
  const total = plans.reduce(
    (sum, { counts }) => ({
      expense: sum.expense + counts.expense,
      task: sum.task + counts.task,
      reminder: sum.reminder + counts.reminder,
      message: sum.message + counts.message,
      payments: sum.payments + counts.payments,
      days: sum.days + counts.days,
    }),
    { expense: 0, task: 0, reminder: 0, message: 0, payments: 0, days: 0 }
  );
  console.log(`\n${GROUPS.length} groups, types: ${[...types].join(', ')}`);
  console.log(`Not made: ${Group.GROUP_TYPES.filter((t) => !types.has(t)).join(', ') || 'none'}`);
  console.log('Totals:', total);
  console.log(`Already seeded groups in the database: ${existing}`);

  if (problems.length) {
    console.log(`\n${problems.length} problem(s):`);
    problems.forEach((p) => console.log(`  - ${p}`));
    throw new Error('Fix the content first');
  }
  console.log('\nChecks passed.');

  if (!APPLY) {
    await mongoose.disconnect();
    console.log('Dry run only. Run again with --apply to write.');
    return;
  }
  // Groups can go in in batches (--content=...): a group already seeded, by
  // name, is skipped, and the manifest gains the new ones.
  const toRun = plans.filter(({ spec }) => !seededNames.has(spec.name));
  plans.filter(({ spec }) => seededNames.has(spec.name)).forEach(({ spec }) => console.log(`  skip ${spec.name}: already seeded`));
  if (!toRun.length) {
    console.log('Nothing new to write.');
    await mongoose.disconnect();
    return;
  }
  const userIds = Object.fromEntries(Object.entries(users).map(([who, u]) => [who, String(u._id)]));
  let manifest;
  if (fs.existsSync(MANIFEST)) {
    manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
    if (manifest.database !== mongoose.connection.db.databaseName) throw new Error('The manifest is for another database');
    if (JSON.stringify(manifest.users) !== JSON.stringify(userIds)) throw new Error('The manifest is for other accounts');
  } else {
    if (existing) throw new Error(`${existing} tagged groups but no manifest at ${MANIFEST}. Find it or run cleanup.js first.`);
    manifest = { tag: TAG, database: mongoose.connection.db.databaseName, startedAt: now.toISOString(), users: userIds, groups: [] };
  }
  const entries = toRun.map(() => ({}));
  manifest.groups.push(...entries);
  const save = () => fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
  save();
  const timer = setInterval(save, 2000);

  let failed = 0;
  await runLimited(toRun, CONCURRENCY, async ({ spec }, i) => {
    try {
      await seedGroup(spec, users, entries[i]);
      console.log(`  ✓ ${spec.name}`);
    } catch (err) {
      failed += 1;
      entries[i].error = err.message;
      console.error(`  ✗ ${spec.name}: ${err.stack}`);
    }
  });
  clearInterval(timer);
  manifest.finishedAt = new Date().toISOString();
  manifest.silenced = Object.fromEntries(
    [...new Set([...Object.keys(manifest.silenced ?? {}), ...Object.keys(quiet.silenced)])].map((k) => [
      k,
      (manifest.silenced?.[k] ?? 0) + (quiet.silenced[k] ?? 0),
    ])
  );
  save();

  console.log(`\nManifest: ${MANIFEST}`);
  console.log('Held back by quiet mode:', quiet.silenced);
  await mongoose.disconnect();
  if (failed) throw new Error(`${failed} group(s) failed; see above. cleanup.js removes what was written.`);
};

main().catch(async (err) => {
  console.error(`\n${err.message}`);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
