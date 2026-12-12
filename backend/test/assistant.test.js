require('../testkit/safeEnv');

/**
 * Tell Daizo: POST /assistant/text, /voice and /commit (spec "Tell Daizo
 * voice spec - Dec 2026").
 *
 * OpenAI is replaced by fakes: the fake answers each command with a scripted
 * make_drafts answer, so these tests check everything the server does around
 * it (checking ids, times, limits, saving), not how well the model
 * understands Hinglish. Nothing leaves this machine. The database
 * tests use a local MongoDB in their own database and are skipped without one.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);

const brain = require('../src/services/assistantBrain.service');
const speech = require('../src/services/speech.service');
const assistant = require('../src/services/assistant.service');
const testers = require('../src/integrations/testers');
const app = require('../src/app');
const User = require('../src/models/User');
const Group = require('../src/models/Group');
const Task = require('../src/models/Task');
const Reminder = require('../src/models/Reminder');
const Expense = require('../src/models/Expense');
const PersonalExpense = require('../src/models/PersonalExpense');
const Message = require('../src/models/Message');
const Notification = require('../src/models/Notification');
const AssistantLog = require('../src/models/AssistantLog');
const WalletSettings = require('../src/models/WalletSettings');
const walletService = require('../src/services/wallet.service');

// --- Fakes ---------------------------------------------------------------------

const blank = {
  groupId: '',
  title: '',
  day: '',
  time: '',
  repeat: '',
  forIds: [],
  list: '',
  items: [],
  amount: 0,
  paidById: '',
  participantIds: [],
  category: '',
  description: '',
  minutes: 0,
  inMinutes: 0,
  taskId: '',
};

// What the fake OpenAI says for each command. A function gets the context.
let script = {};
const brainCalls = [];
brain.outside.respond = async (body) => {
  const message = body.input[0].content;
  const context = JSON.parse(/Context:\n([\s\S]*)\n\nCommand:/.exec(message)[1]);
  const command = /Command:\n([\s\S]*)$/.exec(message)[1];
  brainCalls.push({ body, context, command });
  const scripted = script[command];
  const data = typeof scripted === 'function' ? scripted(context) : scripted;
  return {
    data: data ?? null,
    usage: { inputTokens: 1200, cachedTokens: 0, outputTokens: 150 },
    aiModel: body.model,
    billed: true,
  };
};

// What the fake speech to text hears, and the forms it was sent.
let heard = { text: '', languages: [] };
const speechForms = [];
speech.outside.post = async (form) => {
  speechForms.push(form);
  return { status: 200, body: heard };
};

const originalKey = env.openai.apiKey;
const withKeys = () => {
  env.openai.apiKey = 'sk-test-0123456789abcdef';
  env.openai.assistantFreePerDay = 50;
};
const withoutKeys = () => {
  env.openai.apiKey = '';
};
test.after(() => {
  env.openai.apiKey = originalKey;
});

// An m4a file is enough for the server's length check: an "mvhd" box.
const fakeM4a = (seconds) => {
  const buf = Buffer.alloc(200);
  buf.write('ftypM4A ', 4);
  const at = 40;
  buf.write('mvhd', at);
  buf[at + 4] = 0; // version 0
  buf.writeUInt32BE(1000, at + 4 + 4 + 8); // timescale
  buf.writeUInt32BE(seconds * 1000, at + 4 + 4 + 12); // duration
  return buf;
};

// --- Rules (no database) -------------------------------------------------------

test('times: a past time moves to the next day, no time is 9 AM, all in the person\'s zone', () => {
  const zone = 'Asia/Kolkata';
  const now = new Date('2026-12-07T15:00:00Z'); // Monday, 8:30 PM in India
  const at = assistant.reminderTime({ day: '2026-12-13', time: '10:00' }, zone, now);
  assert.equal(at.toISOString(), '2026-12-13T04:30:00.000Z');
  assert.equal(assistant.reminderTime({ day: '', time: '06:00' }, zone, now).toISOString(), '2026-12-08T00:30:00.000Z');
  assert.equal(assistant.reminderTime({}, zone, now).toISOString(), '2026-12-08T03:30:00.000Z');
  assert.equal(assistant.whenText(at, zone, now), 'Sun 10:00 AM');
});

test('the length of an m4a recording is read from the file', () => {
  assert.equal(speech.mp4Seconds(fakeM4a(5)), 5);
  assert.equal(speech.mp4Seconds(Buffer.from('webm data')), null);
});

test('the answer format is strict JSON and every field is required', () => {
  assert.equal(brain.FORMAT.type, 'json_schema');
  assert.equal(brain.FORMAT.strict, true);
  const draft = brain.FORMAT.schema.properties.drafts.items;
  assert.deepEqual([...draft.required].sort(), Object.keys(draft.properties).sort());
  assert.equal(draft.additionalProperties, false);
  assert.deepEqual([...brain.FORMAT.schema.required].sort(), ['drafts', 'language', 'question', 'spoken']);
});

test('the OpenAI request: Structured Outputs, nothing stored, the default model', () => {
  const body = brain.requestFor('Add milk to groceries', { me: { name: 'Rishi' } }, 'gpt-6.1-terra');
  assert.equal(body.model, 'gpt-6.1-terra');
  assert.equal(body.store, false);
  assert.equal(body.text.format, brain.FORMAT);
  assert.equal(body.instructions, brain.SYSTEM);
  // No thinking by default (fastest), or what the admin panel says.
  assert.deepEqual(body.reasoning, { effort: 'none' });
  assert.deepEqual(brain.requestFor('x', {}, 'gpt-6.1-terra', 'low').reasoning, { effort: 'low' });
  assert.equal(env.openai.assistantEffort, 'none');
  assert.match(body.input[0].content, /^Context:\n\{"me":\{"name":"Rishi"\}\}\n\nCommand:\nAdd milk to groceries$/);
  assert.equal(env.openai.assistantModel, 'gpt-6.1-terra');
  assert.equal(env.openai.transcribeModel, 'gpt-transcribe');
});

test('the speech hint is the names alone, each once', () => {
  assert.equal(speech.promptOf(['Aman Gupta', 'Priya', 'Aman Gupta', '', null]), 'Aman Gupta, Priya');
  assert.equal(speech.promptOf([]), '');
});

test('the panel test for the OpenAI key says when the Tell Daizo models are out of reach', async () => {
  const real = testers.outside.fetch;
  testers.outside.fetch = async (url) => ({ status: /gpt-nope/.test(url) ? 404 : 200 });
  const fine = await testers.openai({ apiKey: 'sk-x', model: 'gpt-5.6-luna', assistantModel: 'gpt-6.1-terra', transcribeModel: 'gpt-transcribe', baseUrl: 'http://127.0.0.1:9/v1' });
  assert.equal(fine.ok, true);
  assert.equal(fine.note, undefined);
  const missing = await testers.openai({ apiKey: 'sk-x', model: 'gpt-5.6-luna', assistantModel: 'gpt-nope', transcribeModel: 'gpt-transcribe', baseUrl: 'http://127.0.0.1:9/v1' });
  assert.equal(missing.ok, true);
  assert.match(missing.note, /"gpt-nope"/);
  testers.outside.fetch = real;
});

// --- Through the API -------------------------------------------------------------

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_assistant';
let db = false;
let server;
let base;

test.before(async () => {
  try {
    await mongoose.connect(DB_URI, { serverSelectionTimeoutMS: 2000 });
    await mongoose.connection.dropDatabase();
    db = true;
  } catch (err) {
    console.log(`assistant database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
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
    withKeys();
    script = {};
    brainCalls.length = 0;
    speechForms.length = 0;
    assistant._drafts.clear();
    await AssistantLog.deleteMany({});
    await run(t);
  });

const sign = (userId) => jwt.sign({ sub: String(userId) }, env.jwtSecret, { expiresIn: '1h' });

const call = async (method, url, { as, body, form, headers = {} } = {}) => {
  const res = await fetch(`${base}/api/v1${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(as ? { Authorization: `Bearer ${sign(as._id)}` } : {}),
      ...headers,
    },
    body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const json = await res.json().catch(() => null);
  // The log is saved after the answer has gone: wait for it before checking it.
  await assistant._settled();
  return { status: res.status, body: json, data: json?.data };
};

let counter = 0;
const person = (name) => {
  counter += 1;
  return User.create({
    name: name ?? `Person ${counter}`,
    email: `assistant${counter}@example.com`,
    password: 'password123',
    emailVerified: true,
  });
};

const flat = async () => {
  const rishi = await person('Rishi Mehta');
  const aman = await person('Aman Gupta');
  const meera = await person('Meera Rao');
  const group = await Group.create({
    name: 'Flat 302',
    groupType: 'home',
    lists: ['todo', 'grocery'],
    members: [rishi._id, aman._id, meera._id],
    createdBy: rishi._id,
    admin: rishi._id,
  });
  return { rishi, aman, meera, group };
};

withDb('a reminder for Aman: a draft first, nothing saved until "Set it"', async () => {
  const { rishi, aman, group } = await flat();
  script['Aman ko Sunday 10 baje rent yaad dilao'] = (ctx) => {
    assert.equal(ctx.group.name, 'Flat 302');
    assert.ok(ctx.group.members.some((m) => m.name === 'Aman Gupta'));
    assert.equal(ctx.me.name, 'Rishi Mehta');
    return {
      language: 'hi-en',
      question: '',
      spoken: "Theek hai, main Aman ko Sunday 10 baje yaad dila dunga.",
      drafts: [{ ...blank, kind: 'reminder', groupId: String(group._id), title: 'Pay rent', day: '2027-01-10', time: '10:00', forIds: [String(aman._id)] }],
    };
  };

  const res = await call('POST', '/assistant/text', {
    as: rishi,
    body: { text: 'Aman ko Sunday 10 baje rent yaad dilao', groupId: String(group._id), tz: 'Asia/Kolkata', source: 'watch' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const { data } = res;
  assert.equal(data.transcript, 'Aman ko Sunday 10 baje rent yaad dilao');
  assert.equal(data.language, 'hi-en');
  assert.equal(data.drafts.length, 1);
  const [draft] = data.drafts;
  assert.match(draft.draftId, /^d_/);
  assert.equal(draft.kind, 'reminder');
  assert.equal(draft.title, 'Pay rent');
  assert.equal(draft.remindAt, '2027-01-10T04:30:00.000Z');
  assert.equal(draft.alarm, true);
  assert.deepEqual(draft.for, [{ _id: String(aman._id), name: 'Aman Gupta' }]);
  assert.equal(draft.summary, 'Pay rent · for Aman · 10 Jan, 10:00 AM');
  assert.equal(await Task.countDocuments(), 0);
  assert.equal(await Reminder.countDocuments(), 0);

  // "Set it"
  const done = await call('POST', '/assistant/commit', { as: rishi, body: { draftId: draft.draftId, source: 'watch' } });
  assert.equal(done.status, 201, JSON.stringify(done.body));
  const { task, reminder } = done.data.created;
  const savedTask = await Task.findById(task._id).lean();
  const savedReminder = await Reminder.findById(reminder._id).lean();
  assert.deepEqual(savedTask.assignees.map(String), [String(aman._id)]);
  assert.equal(savedTask.via, 'watch');
  assert.equal(String(savedTask.alert.reminderId), String(savedReminder._id));
  assert.equal(savedReminder.audience, 'assignees');
  assert.equal(savedReminder.via, 'watch');
  assert.equal(String(savedReminder.createdBy), String(rishi._id));

  // One chat card, marked as made by voice, that opens what was made.
  const cards = await Message.find({ group: group._id }).lean();
  assert.equal(cards.length, 1);
  assert.equal(cards[0].type, 'reminder');
  assert.equal(cards[0].via, 'watch');
  assert.equal(String(cards[0].meta.taskId), String(task._id));
  assert.equal(String(cards[0].meta.reminderId), String(reminder._id));

  // Aman hears it in Daizo's words, once; Rishi is not told about his own command.
  const amans = await Notification.find({ user: aman._id }).lean();
  assert.equal(amans.length, 1);
  assert.equal(amans[0].title, 'Rishi Mehta set a reminder for you');
  assert.match(amans[0].body, /^Pay rent, /);
  assert.equal(await Notification.countDocuments({ user: rishi._id }), 0);

  // A second tap does nothing.
  const again = await call('POST', '/assistant/commit', { as: rishi, body: { draftId: draft.draftId } });
  assert.equal(again.status, 410);
  assert.equal(again.body.code, 'DRAFT_EXPIRED');
  assert.equal(await Task.countDocuments(), 1);

  const log = await AssistantLog.findOne({ user: rishi._id }).lean();
  assert.deepEqual(log.kinds, ['reminder']);
  assert.equal(log.ok, true);
  assert.equal(log.committed, 1);
  assert.equal(log.via, 'watch');
  assert.ok(log.brainUsd > 0);
  assert.equal('transcript' in log, false);
});

withDb('people and groups the model names are checked: strangers are dropped, other groups refused', async () => {
  const { rishi, aman, group } = await flat();
  const stranger = await person('Aman Outsider');
  const other = await Group.create({ name: 'Theirs', members: [stranger._id], createdBy: stranger._id, admin: stranger._id });
  script['remind'] = {
    language: 'en',
    question: '',
    spoken: 'Okay.',
    drafts: [{ ...blank, kind: 'reminder', groupId: String(other._id), title: 'Call', day: '2027-01-10', time: '10:00', forIds: [String(stranger._id), String(aman._id)] }],
  };
  const res = await call('POST', '/assistant/text', { as: rishi, body: { text: 'remind', groupId: String(group._id) } });
  assert.equal(res.status, 200);
  assert.equal(res.data.drafts[0].groupId, String(group._id));
  assert.deepEqual(res.data.drafts[0].for.map((p) => p._id), [String(aman._id)]);

  const outsider = await call('POST', '/assistant/text', { as: rishi, body: { text: 'remind', groupId: String(other._id) } });
  assert.equal(outsider.status, 403);

  // Someone else cannot commit Rishi's draft.
  const theft = await call('POST', '/assistant/commit', { as: aman, body: { draftId: res.data.drafts[0].draftId } });
  assert.equal(theft.status, 410);
});

withDb('a question is passed on, and the edits the app sends are used', async () => {
  const { rishi, aman, meera, group } = await flat();
  script['Meera ko kal yaad dilana'] = {
    language: 'hi-en',
    question: 'Kis time?',
    spoken: '',
    drafts: [{ ...blank, kind: 'reminder', title: 'Call mom', forIds: [String(meera._id)] }],
  };
  const res = await call('POST', '/assistant/text', {
    as: rishi,
    body: { text: 'Meera ko kal yaad dilana', groupId: String(group._id), tz: 'Asia/Kolkata' },
  });
  assert.equal(res.data.question, 'Kis time?');
  const [draft] = res.data.drafts;
  // No time said: 9 AM where they are.
  assert.match(new Date(draft.remindAt).toISOString(), /T03:30:00/);

  const at = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
  const done = await call('POST', '/assistant/commit', {
    as: rishi,
    body: { draftId: draft.draftId, edits: { title: 'Call Mom', remindAt: at, for: [String(aman._id), String(meera._id)] } },
  });
  assert.equal(done.status, 201, JSON.stringify(done.body));
  const task = await Task.findById(done.data.created.task._id).lean();
  assert.equal(task.title, 'Call Mom');
  assert.equal(new Date(task.dueAt).toISOString(), at);
  assert.equal(task.via, 'phone');
  assert.deepEqual(task.assignees.map(String).sort(), [String(aman._id), String(meera._id)].sort());
});

withDb('grocery items go on the Groceries list, an expense splits like a normal one', async () => {
  const { rishi, aman, meera, group } = await flat();
  script['Doodh aur ande lene hain, aur maine 2400 ka DMart diya sabme barabar'] = {
    language: 'hi-en',
    question: '',
    spoken: 'Milk aur eggs add kar diye, aur ₹2,400 DMart ka kharcha.',
    drafts: [
      {
        ...blank,
        kind: 'list_items',
        list: 'grocery',
        items: [
          { title: 'Milk', quantity: '1 litre', section: 'dairy' },
          { title: 'Eggs', quantity: '1 dozen', section: '' },
        ],
      },
      { ...blank, kind: 'expense', amount: 2400, description: 'DMart', category: 'shopping', paidById: String(rishi._id) },
    ],
  };
  const res = await call('POST', '/assistant/text', {
    as: rishi,
    body: { text: 'Doodh aur ande lene hain, aur maine 2400 ka DMart diya sabme barabar', groupId: String(group._id) },
  });
  assert.equal(res.status, 200);
  const [list, money] = res.data.drafts;
  assert.equal(list.summary, 'Milk, Eggs · Groceries');
  assert.deepEqual(list.items[0], { title: 'Milk', quantity: '1 litre', section: 'dairy' });
  assert.equal(money.summary, '₹2,400 · DMart · paid by you · split equally (3)');
  assert.deepEqual(money.paidBy, { _id: String(rishi._id), name: 'Rishi Mehta' });

  const listDone = await call('POST', '/assistant/commit', { as: rishi, body: { draftId: list.draftId } });
  assert.equal(listDone.status, 201);
  const items = await Task.find({ group: group._id }).sort({ createdAt: 1 }).lean();
  assert.deepEqual(items.map((t) => [t.title, t.list, t.quantity]), [
    ['Milk', 'grocery', '1 litre'],
    ['Eggs', 'grocery', '1 dozen'],
  ]);

  const moneyDone = await call('POST', '/assistant/commit', { as: rishi, body: { draftId: money.draftId } });
  assert.equal(moneyDone.status, 201, JSON.stringify(moneyDone.body));
  const expense = await Expense.findById(moneyDone.data.created.expense._id).lean();
  assert.equal(expense.amount, 2400);
  assert.equal(expense.via, 'phone');
  assert.deepEqual(expense.splits.map((s) => s.amount), [800, 800, 800]);
  assert.deepEqual(expense.splits.map((s) => String(s.user)).sort(), [rishi, aman, meera].map((u) => String(u._id)).sort());
  const card = await Message.findOne({ group: group._id, type: 'expense' }).lean();
  assert.equal(card.via, 'phone');
  assert.equal(String(card.meta.expenseId), String(expense._id));
});

withDb('amounts come back in the currency the app asks in (X-Currency), else the saved one', async () => {
  const { rishi, group } = await flat();
  script['20 for coffee'] = (context) => ({
    language: 'en',
    question: '',
    spoken: `Added ${context.currency.symbol}20 for coffee.`,
    drafts: [{ ...blank, kind: 'expense', amount: 20, description: 'Coffee', category: 'food', paidById: String(rishi._id) }],
  });
  const asked = await call('POST', '/assistant/text', {
    as: rishi,
    headers: { 'X-Currency': 'USD' },
    body: { text: '20 for coffee', groupId: String(group._id) },
  });
  assert.equal(asked.status, 200);
  assert.deepEqual(brainCalls.at(-1).context.currency, { code: 'USD', symbol: '$' });
  assert.equal(asked.data.drafts[0].summary, '$20 · Coffee · paid by you · split equally (3)');

  // No header (an older build): the person's saved currency, then rupees.
  await User.updateOne({ _id: rishi._id }, { $set: { currency: 'EUR' } });
  const saved = await call('POST', '/assistant/text', { as: rishi, body: { text: '20 for coffee', groupId: String(group._id) } });
  assert.equal(saved.data.drafts[0].summary, '€20 · Coffee · paid by you · split equally (3)');
  const junk = await call('POST', '/assistant/text', {
    as: rishi,
    headers: { 'X-Currency': 'BTC' },
    body: { text: '20 for coffee', groupId: String(group._id) },
  });
  assert.equal(junk.data.drafts[0].summary, '€20 · Coffee · paid by you · split equally (3)');
});

withDb('Just me: a personal reminder rings only for me and tells nobody; a personal expense', async () => {
  const rishi = await person('Rishi Solo');
  script['Kal subah 6 baje uthana'] = {
    language: 'hi-en',
    question: '',
    spoken: 'Kal subah 6 baje utha dunga.',
    drafts: [{ ...blank, kind: 'reminder', title: 'Wake up', day: '2027-02-01', time: '06:00' }],
  };
  script['500 ka petrol'] = {
    language: 'hi-en',
    question: '',
    spoken: 'Petrol ₹500 add kiya.',
    drafts: [{ ...blank, kind: 'expense', amount: 500, description: 'Petrol', category: 'travel' }],
  };
  const res = await call('POST', '/assistant/text', { as: rishi, body: { text: 'Kal subah 6 baje uthana', groupId: '' } });
  assert.equal(res.status, 200);
  assert.equal(res.data.drafts[0].groupId, null);
  const done = await call('POST', '/assistant/commit', { as: rishi, body: { draftId: res.data.drafts[0].draftId } });
  assert.equal(done.status, 201, JSON.stringify(done.body));
  const reminder = await Reminder.findById(done.data.created.reminder._id).lean();
  assert.equal(reminder.group, null);
  assert.equal(reminder.audience, 'me');
  const task = await Task.findById(done.data.created.task._id).lean();
  assert.equal(task.group, null);
  assert.equal(String(task.owner), String(rishi._id));
  assert.equal(await Message.countDocuments({ sender: rishi._id }), 0);

  const spend = await call('POST', '/assistant/text', { as: rishi, body: { text: '500 ka petrol' } });
  const spent = await call('POST', '/assistant/commit', { as: rishi, body: { draftId: spend.data.drafts[0].draftId } });
  assert.equal(spent.status, 201, JSON.stringify(spent.body));
  const mine = await PersonalExpense.findById(spent.data.created.expense._id).lean();
  assert.equal(mine.amount, 500);
  assert.equal(mine.category, 'travel');
  assert.equal(mine.via, 'phone');
});

withDb('"Aaj kya karna hai?" reads today out and makes no draft', async () => {
  const rishi = await person('Rishi Today');
  await Task.create({ group: null, owner: rishi._id, title: 'Pay credit card', dueAt: new Date(Date.now() + 60 * 1000), createdBy: rishi._id });
  script['Aaj kya karna hai?'] = { language: 'hi-en', question: '', spoken: '', drafts: [{ ...blank, kind: 'today' }] };
  const res = await call('POST', '/assistant/text', { as: rishi, body: { text: 'Aaj kya karna hai?', tz: 'UTC' } });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.drafts, []);
  assert.match(res.data.spoken, /^Aaj 1 kaam: Pay credit card/);
});

withDb('voice: OpenAI hears it with the group\'s names, the length is checked, the cost is logged', async () => {
  const { rishi, group } = await flat();
  heard = { text: '25 minute ka timer, kitchen saaf karna', languages: [{ code: 'hi' }], usage: { type: 'duration', seconds: 3.2 } };
  script['25 minute ka timer, kitchen saaf karna'] = {
    language: 'hi-en',
    question: '',
    spoken: '25 minute ka timer.',
    drafts: [{ ...blank, kind: 'timer', minutes: 25, title: 'Kitchen saaf' }],
  };
  const form = new FormData();
  form.append('audio', new Blob([fakeM4a(4)], { type: 'audio/m4a' }), 'command.m4a');
  form.append('groupId', String(group._id));
  form.append('tz', 'Asia/Kolkata');
  form.append('source', 'phone');
  const res = await call('POST', '/assistant/voice', { as: rishi, form });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.data.transcript, '25 minute ka timer, kitchen saaf karna');
  assert.equal(res.data.drafts[0].summary, '25 min timer · Kitchen saaf');
  const log = await AssistantLog.findOne({ user: rishi._id }).lean();
  assert.equal(log.input, 'voice');
  assert.equal(log.audioSeconds, 4);
  // How long each OpenAI call took, and the thinking setting used.
  assert.ok(log.speechMs >= 0 && log.brainMs >= 0 && log.speechMs + log.brainMs <= log.ms);
  assert.equal(log.effort, 'none');
  assert.ok(log.speechUsd > 0);
  assert.ok(log.brainUsd > 0);
  // Sent: the recording, the model, and the members' names as the hint; no language.
  const sent = speechForms[0];
  assert.equal(sent.get('model'), 'gpt-transcribe');
  assert.equal(sent.get('prompt'), 'Rishi Mehta, Aman Gupta, Meera Rao');
  assert.equal(sent.get('language'), null);
  assert.ok(sent.get('file') instanceof Blob);

  const long = new FormData();
  long.append('audio', new Blob([fakeM4a(45)], { type: 'audio/m4a' }), 'long.m4a');
  const tooLong = await call('POST', '/assistant/voice', { as: rishi, form: long });
  assert.equal(tooLong.status, 413);
  assert.equal(tooLong.body.code, 'AUDIO_TOO_LONG');

  const big = new FormData();
  big.append('audio', new Blob([Buffer.alloc(2 * 1024 * 1024 + 10)], { type: 'audio/m4a' }), 'big.m4a');
  assert.equal((await call('POST', '/assistant/voice', { as: rishi, form: big })).status, 413);

  heard = { text: '', languages: [] };
  const silence = new FormData();
  silence.append('audio', new Blob([fakeM4a(2)], { type: 'audio/m4a' }), 'quiet.m4a');
  const quiet = await call('POST', '/assistant/voice', { as: rishi, form: silence });
  assert.equal(quiet.status, 200);
  assert.deepEqual(quiet.data.drafts, []);
});

withDb('every command costs the Tell Daizo price; one that does nothing is given back; 402 NO_CREDITS before OpenAI', async () => {
  const rishi = await person('Rishi Counter');
  env.openai.assistantFreePerDay = 0;
  await WalletSettings.updateOne({ key: 'wallet' }, { $set: { 'prices.tellDaizo': 2 } }, { upsert: true });
  try {
    const start = await walletService.balanceOf(rishi._id);
    script['Kal subah 6 baje uthana'] = {
      language: 'hi-en',
      question: '',
      spoken: 'Kal subah 6 baje utha dunga.',
      drafts: [{ ...blank, kind: 'reminder', title: 'Wake up', day: '2027-02-01', time: '06:00' }],
    };
    const done = await call('POST', '/assistant/text', { as: rishi, body: { text: 'Kal subah 6 baje uthana', groupId: '' } });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.data.drafts.length, 1);
    assert.equal(await walletService.balanceOf(rishi._id), start - 2);

    // Not understood: nothing to set, so not paid for.
    script.hello = { language: 'en', question: '', spoken: 'Try: remind Aman to pay rent on Sunday.', drafts: [] };
    const nothing = await call('POST', '/assistant/text', { as: rishi, body: { text: 'hello' } });
    assert.equal(nothing.status, 200);
    assert.equal(await walletService.balanceOf(rishi._id), start - 2);
    assert.equal(await AssistantLog.countDocuments({ user: rishi._id, charged: true }), 1);

    // Too few credits: refused before anything is sent to OpenAI.
    await WalletSettings.updateOne({ key: 'wallet' }, { $set: { 'prices.tellDaizo': 100000 } });
    const before = brainCalls.length;
    const broke = await call('POST', '/assistant/text', { as: rishi, body: { text: 'Kal subah 6 baje uthana', groupId: '' } });
    assert.equal(broke.status, 402);
    assert.equal(broke.body.code, 'NO_CREDITS');
    assert.equal(broke.body.needed, 100000);
    assert.equal(broke.body.balance, start - 2);
    assert.equal(broke.body.feature, 'tell_daizo');
    assert.equal(brainCalls.length, before);

    // Free ones of the day, when the OpenAI card gives some, come first.
    const meera = await person('Meera Counter');
    env.openai.assistantFreePerDay = 1;
    const free = await call('POST', '/assistant/text', { as: meera, body: { text: 'Kal subah 6 baje uthana', groupId: '' } });
    assert.equal(free.status, 200);
    const second = await call('POST', '/assistant/text', { as: meera, body: { text: 'Kal subah 6 baje uthana', groupId: '' } });
    assert.equal(second.status, 402);

    // A price of 0: every command is free.
    await WalletSettings.updateOne({ key: 'wallet' }, { $set: { 'prices.tellDaizo': 0 } });
    assert.equal((await call('POST', '/assistant/text', { as: meera, body: { text: 'Kal subah 6 baje uthana', groupId: '' } })).status, 200);
  } finally {
    await WalletSettings.deleteMany({});
  }
});

withDb('not set up: 503; signed out: 401', async () => {
  const rishi = await person('Rishi Nokeys');
  withoutKeys();
  const res = await call('POST', '/assistant/text', { as: rishi, body: { text: 'hello' } });
  assert.equal(res.status, 503);
  assert.equal(res.body.code, 'ASSISTANT_UNAVAILABLE');
  assert.equal((await call('POST', '/assistant/text', { body: { text: 'hello' } })).status, 401);
});

// --- Reminders after midnight (server brief 12 Dec 2026, item 4) --------------------

withDb('"in 1 minute" from the Watch is saved for a minute later today, and every phone it rings on is told', async () => {
  const { rishi, aman, group } = await flat();
  const pushService = require('../src/services/push.service');
  const realSend = pushService.sendToUsers;
  const pushes = [];
  pushService.sendToUsers = async (ids, content, options) => {
    pushes.push({ ids: ids.map(String), content, options });
  };
  try {
    script['remind me and Aman in 1 minute'] = () => ({
      language: 'en',
      question: '',
      spoken: 'Okay.',
      drafts: [{ ...blank, kind: 'reminder', groupId: String(group._id), title: 'Test', inMinutes: 1, forIds: [String(rishi._id), String(aman._id)] }],
    });
    const before = Date.now();
    const res = await call('POST', '/assistant/text', {
      as: rishi,
      body: { text: 'remind me and Aman in 1 minute', groupId: String(group._id), tz: 'Asia/Kolkata', source: 'watch' },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const at = new Date(res.data.drafts[0].remindAt).getTime();
    assert.ok(at >= before + 59 * 1000 && at <= Date.now() + 61 * 1000, 'a minute from when it was said, not a day');

    const done = await call('POST', '/assistant/commit', { as: rishi, body: { draftId: res.data.drafts[0].draftId, source: 'watch' } });
    assert.equal(done.status, 201, JSON.stringify(done.body));
    const saved = await Reminder.findById(done.data.created.reminder._id).lean();
    assert.equal(saved.remindAt.getTime(), at);
    assert.equal(saved.via, 'watch');

    // The same silent alarm push an app-made reminder sends, to both phones.
    const sync = pushes.find((p) => p.content.data?.type === 'reminder-sync' && p.content.data.action === 'upsert');
    assert.ok(sync, 'reminder-sync push sent');
    assert.equal(sync.options?.silent, true);
    assert.deepEqual([...sync.ids].sort(), [String(rishi._id), String(aman._id)].sort());
    assert.equal(sync.content.data.reminder._id, String(saved._id));
  } finally {
    pushService.sendToUsers = realSend;
  }
});

withDb('"Set it" tapped after the minute has passed rings straight away instead of failing', async () => {
  const { rishi, group } = await flat();
  script['remind me in 1 minute'] = () => ({
    language: 'en',
    question: '',
    spoken: 'Okay.',
    drafts: [{ ...blank, kind: 'reminder', groupId: String(group._id), title: 'Late tap', inMinutes: 1 }],
  });
  const res = await call('POST', '/assistant/text', {
    as: rishi,
    body: { text: 'remind me in 1 minute', groupId: String(group._id), tz: 'Asia/Kolkata' },
  });
  const { draftId } = res.data.drafts[0];
  // As if they waited three minutes before tapping.
  assistant._drafts.get(draftId).draft.remindAt = new Date(Date.now() - 2 * 60 * 1000);
  const done = await call('POST', '/assistant/commit', { as: rishi, body: { draftId } });
  assert.equal(done.status, 201, JSON.stringify(done.body));
  const saved = await Reminder.findById(done.data.created.reminder._id).lean();
  assert.ok(saved.remindAt.getTime() > Date.now(), 'still ahead, so the phones can arm it');
  assert.ok(saved.remindAt.getTime() < Date.now() + 60 * 1000, 'and soon');
});

// --- Speed (server brief 12 Dec 2026, item 2) ----------------------------------------

withDb('the "Tell Daizo thinking" setting goes to OpenAI, and the answer does not wait for the log', async () => {
  const { rishi, group } = await flat();
  script['add milk'] = () => ({
    language: 'en',
    question: '',
    spoken: 'Okay.',
    drafts: [{ ...blank, kind: 'list_items', groupId: String(group._id), items: [{ title: 'Milk', quantity: '', section: 'dairy' }] }],
  });
  const realSave = AssistantLog.prototype.save;
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  // The row made before OpenAI is called saves at once; the one after the answer waits.
  AssistantLog.prototype.save = function hold(...args) {
    return this.isNew ? realSave.apply(this, args) : held.then(() => realSave.apply(this, args));
  };
  env.openai.assistantEffort = 'low';
  try {
    const user = await User.findById(rishi._id);
    const answer = await assistant.ask({ user, text: 'add milk', groupId: String(group._id), tz: 'Asia/Kolkata' });
    assert.equal(answer.drafts.length, 1);
    assert.equal(brainCalls.at(-1).body.reasoning.effort, 'low');
    // Answered while the log was still waiting to be saved.
    assert.equal((await AssistantLog.findOne({ user: rishi._id }).lean()).ok, false);
  } finally {
    AssistantLog.prototype.save = realSave;
    env.openai.assistantEffort = 'none';
    release();
  }
  await assistant._settled();
  const log = await AssistantLog.findOne({ user: rishi._id }).lean();
  assert.equal(log.ok, true);
  assert.equal(log.effort, 'low');
  assert.ok(log.brainMs >= 0 && log.speechMs === null);
});
