require('../testkit/safeEnv');

/**
 * POST /assistant/transcribe (Rishi's brief, 12 Dec): a voice note of up to 2
 * minutes for the "Anything else?" box on Plan with AI, back as English text.
 * No drafts, no log row, no credits. OpenAI is replaced by fakes; nothing
 * leaves this machine. The database tests use a local MongoDB in their own
 * database and are skipped without one.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);

const speech = require('../src/services/speech.service');
const appRelease = require('../src/services/appRelease.service');
const app = require('../src/app');
const User = require('../src/models/User');
const AssistantLog = require('../src/models/AssistantLog');
const CreditTransaction = require('../src/models/CreditTransaction');
const Wallet = require('../src/models/Wallet');

// --- Fakes ---------------------------------------------------------------------

let heard = { text: '', languages: [] };
const speechCalls = [];
speech.outside.post = async (form, settings) => {
  speechCalls.push({ form, settings });
  return { status: 200, body: heard };
};
let translated = null;
const translateCalls = [];
speech.outside.respond = async (body) => {
  translateCalls.push(body);
  if (translated instanceof Error) throw translated;
  return { data: { text: translated }, usage: null, aiModel: body.model, billed: true };
};

const originalKey = env.openai.apiKey;
const originalPlanner = env.openai.smartPlanner;
test.after(() => {
  env.openai.apiKey = originalKey;
  env.openai.smartPlanner = originalPlanner;
});

// An m4a file is enough for the server's length check: an "mvhd" box.
const fakeM4a = (seconds, size = 200) => {
  const buf = Buffer.alloc(size);
  buf.write('ftypM4A ', 4);
  const at = 40;
  buf.write('mvhd', at);
  buf[at + 4] = 0;
  buf.writeUInt32BE(1000, at + 4 + 4 + 8);
  buf.writeUInt32BE(seconds * 1000, at + 4 + 4 + 12);
  return buf;
};

// --- Rules (no database) -------------------------------------------------------

test('English stays as it is; Hindi, Devanagari and Hinglish are translated', () => {
  assert.equal(speech.isEnglish('Add a beach day and a casino at night', 'en'), true);
  assert.equal(speech.isEnglish('Add a beach day', null), true);
  assert.equal(speech.isEnglish('We want to do Baga and Tito lane, bachelor party', 'en'), true);
  assert.equal(speech.isEnglish('mujhe ek din aur chahiye, beach pe chalo yaar', 'en'), false);
  assert.equal(speech.isEnglish('हमें गोवा में एक दिन और चाहिए', null), false);
  assert.equal(speech.isEnglish('Add a day', 'hi'), false);
});

test('the server tells the apps which features it has; the planner follows the admin switch', () => {
  env.openai.smartPlanner = 'off';
  assert.deepEqual(appRelease.featuresNow(), { reminderPeople: true, transcribe: true, itineraryPlanner: false });
  env.openai.smartPlanner = 'on';
  assert.equal(appRelease.featuresNow().itineraryPlanner, true);
  env.openai.smartPlanner = 'off';
});

// --- Through the API -------------------------------------------------------------

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_transcribe';
let db = false;
let server;
let base;

test.before(async () => {
  try {
    await mongoose.connect(DB_URI, { serverSelectionTimeoutMS: 2000 });
    await mongoose.connection.dropDatabase();
    db = true;
  } catch (err) {
    console.log(`transcribe database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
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
    env.openai.apiKey = 'sk-test-0123456789abcdef';
    heard = { text: '', languages: [] };
    translated = null;
    speechCalls.length = 0;
    translateCalls.length = 0;
    await run(t);
  });

const sign = (userId) => jwt.sign({ sub: String(userId) }, env.jwtSecret, { expiresIn: '1h' });

let counter = 0;
const person = () => {
  counter += 1;
  return User.create({ name: `Note ${counter}`, email: `note${counter}@example.com`, password: 'password123', emailVerified: true });
};

const send = async (user, audio, { type = 'audio/m4a', field = 'audio' } = {}) => {
  const form = new FormData();
  if (audio) form.append(field, new Blob([audio], { type }), 'note.m4a');
  form.append('tz', 'Asia/Kolkata');
  const res = await fetch(`${base}/api/v1/assistant/transcribe`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${sign(user._id)}` },
    body: form,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json, data: json?.data };
};

withDb('an English note comes back as heard: no translation, no log, no credits', async () => {
  const me = await person();
  heard = { text: 'A bachelor party. Beach every day, famous lunches and go karting.', languages: [{ code: 'en' }] };
  const res = await send(me, fakeM4a(45));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.data, { text: 'A bachelor party. Beach every day, famous lunches and go karting.' });
  assert.equal(translateCalls.length, 0);
  assert.equal(speechCalls.length, 1);
  assert.equal(speechCalls[0].form.get('model'), 'gpt-transcribe');
  assert.ok(speechCalls[0].settings.timeoutMs >= 30000, 'a long note gets longer to be heard');
  assert.equal(await AssistantLog.countDocuments({}), 0);
  assert.equal(await CreditTransaction.countDocuments({}), 0);
  assert.equal(await Wallet.countDocuments({}), 0);
});

withDb('a Hinglish note comes back in English; a failed translation gives the words as heard', async () => {
  const me = await person();
  heard = { text: 'Hum bachelor party ke liye ja rahe hain, har din beach chahiye aur Tito lane bhi', languages: [{ code: 'hi' }] };
  translated = 'We are going for a bachelor party; we want a beach every day and Tito Lane too.';
  const res = await send(me, fakeM4a(30));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.data.text, translated);
  assert.equal(translateCalls.length, 1);
  assert.equal(translateCalls[0].input, heard.text);
  assert.equal(translateCalls[0].store, false);

  translated = new Error('OpenAI down');
  const again = await send(me, fakeM4a(30));
  assert.equal(again.status, 200);
  assert.equal(again.data.text, heard.text);
});

withDb('2 minutes at most, 5 MB at most, nothing heard is an empty text', async () => {
  const me = await person();
  heard = { text: 'Go karting on day 2', languages: [{ code: 'en' }] };
  assert.equal((await send(me, fakeM4a(118))).status, 200);
  const long = await send(me, fakeM4a(130));
  assert.equal(long.status, 413);
  assert.equal(long.body.code, 'AUDIO_TOO_LONG');
  assert.match(long.body.message, /2 minutes/);

  const big = await send(me, fakeM4a(60, 5 * 1024 * 1024 + 10));
  assert.equal(big.status, 413);

  heard = { text: '   ', languages: [] };
  const empty = await send(me, fakeM4a(5));
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.data, { text: '' });

  const wrongField = await send(me, fakeM4a(5), { field: 'file' });
  assert.equal(wrongField.status, 400);
  const notAudio = await send(me, Buffer.from('hello'), { type: 'text/plain' });
  assert.equal(notAudio.status, 400);
});

withDb('without OpenAI set up it says so', async () => {
  const me = await person();
  env.openai.apiKey = '';
  const res = await send(me, fakeM4a(5));
  assert.equal(res.status, 503);
  assert.equal(res.body.code, 'ASSISTANT_UNAVAILABLE');
});
