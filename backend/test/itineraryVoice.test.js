require('../testkit/safeEnv');

/**
 * Changing a trip's itinerary with Tell Daizo (Rishi's brief, 11 Dec 2026),
 * through the real routes: /assistant/text and /voice with focus "itinerary"
 * or a follow-up, /assistant/commit, and POST /groups/:id/itinerary/undo/:draftId.
 *
 * OpenAI, the web search and Google Places are stand-ins that answer from a
 * script: these tests check what the server does around them (checking refs,
 * finding places, moving later activities, admins only, credits, undo), not
 * how well a model understands a request. Nothing leaves this machine. The
 * database tests need MongoDB on 127.0.0.1:27017 (skipped otherwise).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);

const app = require('../src/app');
const voice = require('../src/services/itineraryVoice.service');
const tripEvents = require('../src/services/tripEvents.service');
const google = require('../src/services/googlePlaces.service');
const places = require('../src/services/places.service');
const brain = require('../src/services/assistantBrain.service');
const speech = require('../src/services/speech.service');
const assistant = require('../src/services/assistant.service');
const walletService = require('../src/services/wallet.service');
const realtime = require('../src/realtime/socket');
const User = require('../src/models/User');
const Group = require('../src/models/Group');
const Message = require('../src/models/Message');
const ItineraryDay = require('../src/models/ItineraryDay');
const ItineraryUndo = require('../src/models/ItineraryUndo');
const WalletSettings = require('../src/models/WalletSettings');
const AssistantLog = require('../src/models/AssistantLog');

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_itinerary_voice';
const KEY = 'AIzaTestOnlyKey0123456789abcdefghijklmno';
let db = false;
let server;
let base;

// ---- Pure rules ----------------------------------------------------------------

test('times: saved "h:mm AM" to 24-hour and back, and a local time with its offset', () => {
  assert.equal(voice.to24('9:30 AM'), '09:30');
  assert.equal(voice.to24('12:05 AM'), '00:05');
  assert.equal(voice.to24('1:15 PM'), '13:15');
  assert.equal(voice.to24(''), '');
  assert.equal(voice.to12('21:30'), '9:30 PM');
  assert.equal(voice.to12('00:00'), '12:00 AM');
  assert.equal(voice.to12('12:00'), '12:00 PM');
  assert.equal(voice.to12('25:00'), '');
  assert.equal(voice.isoAt('2026-12-18', '22:30', 'Asia/Kolkata'), '2026-12-18T22:30:00+05:30');
  assert.equal(voice.isoAt('2026-07-01', '09:00', 'Europe/London'), '2026-07-01T09:00:00+01:00');
  assert.equal(voice.shortAddress('Shop 4, Calangute Road, Candolim, Goa 403515, India'), 'Candolim, Goa');
  assert.equal(voice.iconFor(['night_club', 'bar'], 'Club Cubana'), 'musical-notes-outline');
  assert.equal(voice.iconFor([], 'Burger Factory Cafe'), 'cafe-outline');
});

const plainDay = (n, activities) => ({
  _id: new mongoose.Types.ObjectId(),
  dayNumber: n,
  title: `Day ${n}`,
  activities: activities.map(([time, title, endTime = '', extra = {}]) => ({
    _id: new mongoose.Types.ObjectId(),
    time,
    endTime,
    title,
    location: '',
    icon: 'location-outline',
    ...extra,
  })),
});
const refsOf = (days) => {
  const refs = new Map();
  let i = 0;
  for (const day of days) for (const activity of day.activities) refs.set(`a${(i += 1)}`, { day, activity });
  return refs;
};

test('changes: unknown refs, unknown days, repeats and empty changes are dropped', () => {
  const days = [plainDay(1, [['9:00 AM', 'Breakfast'], ['11:00 AM', 'Panaji market']]), plainDay(2, [['4:00 PM', 'Beach']])];
  const refs = refsOf(days);
  const blank = { ref: '', day: 1, toDay: 0, time: '', durationMins: 0, title: '', placeQuery: '' };
  const out = voice.readChanges(
    [
      { ...blank, action: 'replace', ref: 'a2', title: 'Burger Factory Cafe', placeQuery: 'Burger Factory Cafe Panaji' },
      { ...blank, action: 'remove', ref: 'a2' }, // the same activity twice
      { ...blank, action: 'remove', ref: 'a9' }, // no such activity
      { ...blank, action: 'add', day: 7, title: 'Party' }, // no such day
      { ...blank, action: 'add', day: 2 }, // nothing to add
      { ...blank, action: 'move', ref: 'a3', toDay: 5 }, // no such day to move to
      { ...blank, action: 'update', ref: 'a1' }, // nothing changes
      { ...blank, action: 'explode', ref: 'a1' },
      { ...blank, action: 'move', ref: 'a3', time: '18:00' },
      { ...blank, action: 'add', day: 2, time: '22:30', title: 'Night out', durationMins: 9999 },
    ],
    { refs, days }
  );
  assert.deepEqual(out.map((c) => c.action), ['replace', 'move', 'add']);
  assert.equal(out[0].activity.title, 'Panaji market');
  assert.equal(out[2].durationMins, 0, 'a length over 16 hours is ignored');
});

test('a swap that runs longer moves the activities after it, keeping their length; done ones stay', () => {
  const day = plainDay(1, [
    ['9:00 AM', 'Breakfast', '10:00 AM'],
    ['11:00 AM', 'Panaji market', '12:30 PM'],
    ['1:00 PM', 'Lunch', '2:00 PM'],
    ['2:15 PM', 'Fort Aguada'],
    ['8:00 PM', 'Dinner'],
  ]);
  const intents = [
    { action: 'replace', day, activity: day.activities[1], toDay: null, time: '11:00', durationMins: 150, title: 'Burger Factory Cafe', placeQuery: 'Burger Factory Cafe Panaji Goa' },
  ];
  const place = { placeId: 'ChIJburger', name: 'Burger Factory Cafe', address: '18th June Rd, Panaji, Goa 403001, India', lat: 15.49, lng: 73.82, types: ['cafe'] };
  const ops = voice.opsFor(intents, new Map([['Burger Factory Cafe Panaji Goa', place]]));
  assert.equal(ops[0].write.time, '11:00 AM');
  assert.equal(ops[0].write.endTime, '1:30 PM');
  assert.equal(ops[0].write.location, 'Panaji, Goa');
  assert.equal(ops[0].write.placeId, 'ChIJburger');
  assert.deepEqual(ops[0].after.place, { placeId: 'ChIJburger', name: 'Burger Factory Cafe', address: place.address, lat: 15.49, lng: 73.82 });

  const shifts = voice.shiftsFor(ops, new Map([[String(day._id), day]]));
  // Lunch 1:00-2:00 moves to 1:30-2:30; that pushes Fort Aguada (2:15, 1 hour) to 2:30. Dinner stays.
  assert.deepEqual(
    shifts.map((op) => [op.before.title, op.before.time, op.after.time, op.write.endTime]),
    [
      ['Lunch', '13:00', '13:30', '2:30 PM'],
      ['Fort Aguada', '14:15', '14:30', ''],
    ]
  );
  assert.equal(
    voice.describe([...ops, ...shifts]),
    'Swapped Panaji market for Burger Factory Cafe on day 1 at 11:00 AM. Lunch moves to 1:30 PM, Fort Aguada moves to 2:30 PM.'
  );

  // An activity already ticked off is never moved.
  day.activities[2].done = true;
  const kept = voice.shiftsFor(ops, new Map([[String(day._id), day]]));
  assert.ok(!kept.some((op) => op.before.title === 'Lunch'));
});

test('overlaps that were already there are left alone, and nothing is pushed past midnight', () => {
  const day = plainDay(2, [
    ['7:00 PM', 'Dinner', '8:30 PM'],
    ['8:00 PM', 'Sunset cruise'], // already overlapping dinner
    ['11:30 PM', 'Night swim', '11:59 PM'],
  ]);
  const ops = voice.opsFor(
    [{ action: 'add', day, activity: null, toDay: null, time: '22:30', durationMins: 120, title: 'Club Cubana', placeQuery: '' }],
    new Map()
  );
  const shifts = voice.shiftsFor(ops, new Map([[String(day._id), day]]));
  assert.deepEqual(shifts, [], 'the night swim would end after midnight, so it stays; the cruise overlap was there before');
});

test('events: only ones linked to a page the search read, and inside the trip dates', () => {
  const data = {
    events: [
      { title: 'Sunburn Arena', category: 'festival', start: '2026-12-19T16:00', venue: 'Vagator', area: 'North Goa', url: 'https://www.sunburn.in/goa', imageUrl: 'https://sunburn.in/img.jpg' },
      { title: 'Sunburn Arena', category: 'festival', start: '2026-12-19', venue: '', area: '', url: 'https://sunburn.in/goa', imageUrl: '' }, // the same again
      { title: 'New Year Bash', category: 'party', start: '2026-12-31T22:00', venue: '', area: '', url: 'https://sunburn.in/nye', imageUrl: '' }, // after the trip
      { title: 'Made-up gig', category: 'concert', start: '2026-12-18T21:00', venue: '', area: '', url: 'https://nowhere.example/gig', imageUrl: '' }, // a page not read
      { title: 'Jazz night', category: 'live_music', start: '2026-12-18T21:00', venue: 'Cafe Mambos', area: 'Baga', url: 'https://insider.in/jazz', imageUrl: 'https://cdn.other.example/a.jpg' },
    ],
  };
  const events = tripEvents.checkEvents(data, {
    sources: ['https://sunburn.in/', 'https://insider.in/goa'],
    from: '2026-12-18',
    to: '2026-12-20',
  });
  assert.deepEqual(
    events.map((e) => [e.title, e.date, e.time, e.imageUrl]),
    [
      ['Sunburn Arena', '2026-12-19', '16:00', 'https://sunburn.in/img.jpg'],
      ['Jazz night', '2026-12-18', '21:00', null],
    ]
  );
});

// ---- Through the routes ----------------------------------------------------------

const sign = (userId) => jwt.sign({ sub: String(userId) }, env.jwtSecret, { expiresIn: '1h' });
const call = async (method, url, userId, body) => {
  const isForm = body instanceof FormData;
  const res = await fetch(`${base}/api/v1${url}`, {
    method,
    headers: { Authorization: `Bearer ${sign(userId)}`, ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json, data: json?.data };
};

// The model's answer for each request, by its text. A function gets the request body.
let script = {};
let modelCalls = [];
let eventsAnswer = null;
let eventCalls = 0;
let brainCalls = 0;
let googleCalls = [];
let events = [];
// Google: answers by the words searched for.
const GOOGLE = {
  burger: [{ id: 'ChIJBurgerFactoryCafe1', displayName: { text: 'Burger Factory Cafe' }, formattedAddress: '18th June Rd, Panaji, Goa 403001, India', location: { latitude: 15.4989, longitude: 73.8278 }, types: ['cafe', 'restaurant'] }],
  nightclub: [
    { id: 'ChIJClubCubana000001', displayName: { text: 'Club Cubana' }, formattedAddress: 'Arpora Hill, Arpora, Goa 403518, India', location: { latitude: 15.5747, longitude: 73.7669 }, types: ['night_club'], rating: 4.0, userRatingCount: 9800 },
    { id: 'ChIJLPLoungeGoa00001', displayName: { text: 'LPK Waterfront' }, formattedAddress: 'Nerul, Goa 403114, India', location: { latitude: 15.5017, longitude: 73.7814 }, types: ['night_club', 'bar'], rating: 4.2, userRatingCount: 21000 },
    { id: 'ChIJTitosBaga0000001', displayName: { text: "Tito's" }, formattedAddress: "Tito's Lane, Baga, Goa 403516, India", location: { latitude: 15.5553, longitude: 73.7517 }, types: ['night_club', 'bar'], rating: 3.9, userRatingCount: 15000 },
  ],
};
const jsonResponse = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const saved = {};
const stub = () => {
  script = {};
  modelCalls = [];
  eventsAnswer = null;
  eventCalls = 0;
  brainCalls = 0;
  googleCalls = [];
  events = [];
  saved.respond = voice.outside.respond;
  saved.events = tripEvents.outside.respond;
  saved.brain = brain.outside.respond;
  saved.speech = speech.outside.post;
  saved.fetch = google.outside.fetch;
  saved.geocode = places.geocodeDestination;
  saved.emitToGroup = realtime.emitToGroup;
  saved.openaiKey = env.openai.apiKey;
  saved.googleKey = env.googlePlaces.apiKey;
  env.openai.apiKey = 'sk-test-0123456789abcdef';
  env.googlePlaces.apiKey = KEY;
  voice.outside.respond = async (body) => {
    modelCalls.push(body);
    const text = body.input.at(-1).content;
    const scripted = script[text];
    if (!scripted) throw new Error(`no scripted answer for "${text}"`);
    return { data: typeof scripted === 'function' ? scripted(body) : scripted, usage: { inputTokens: 900, outputTokens: 120 }, aiModel: body.model };
  };
  tripEvents.outside.respond = async () => {
    eventCalls += 1;
    return eventsAnswer;
  };
  brain.outside.respond = async () => {
    brainCalls += 1;
    throw new Error('the general Tell Daizo step should not be asked');
  };
  google.outside.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    googleCalls.push(body);
    const words = body.textQuery.toLowerCase();
    const found = Object.entries(GOOGLE).find(([word]) => words.includes(word))?.[1] ?? [];
    return jsonResponse(200, { places: found.slice(0, body.pageSize) });
  };
  places.geocodeDestination = async () => ({ placeId: 'geo-goa', name: 'Goa', formatted: 'Goa, India', lat: 15.3, lon: 74.1, bbox: [73.6, 14.9, 74.3, 15.8] });
  realtime.emitToGroup = (groupId, event, payload) => events.push({ groupId, event, payload });
  google.resetBreaker();
};
const unstub = () => {
  voice.outside.respond = saved.respond;
  tripEvents.outside.respond = saved.events;
  brain.outside.respond = saved.brain;
  speech.outside.post = saved.speech;
  google.outside.fetch = saved.fetch;
  places.geocodeDestination = saved.geocode;
  realtime.emitToGroup = saved.emitToGroup;
  env.openai.apiKey = saved.openaiKey;
  env.googlePlaces.apiKey = saved.googleKey;
  google.resetBreaker();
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
      await assistant._settled();
      unstub();
    }
  });

test.before(async () => {
  try {
    await mongoose.connect(DB_URI, { serverSelectionTimeoutMS: 2000 });
    await mongoose.connection.dropDatabase();
    db = true;
    await WalletSettings.updateOne({ key: 'wallet' }, { $set: { 'prices.aiItinerary': 20 } }, { upsert: true });
  } catch (err) {
    console.log(`itineraryVoice database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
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

let n = 0;
const makeUser = (name) => {
  n += 1;
  return User.create({ name, email: `itin${n}@example.test`, password: 'Passw0rd!x', emailVerified: true });
};

const noon = (iso) => new Date(`${iso}T06:30:00Z`); // local noon in India
const goaTrip = async () => {
  const rishi = await makeUser('Rishi');
  const ben = await makeUser('Ben');
  const group = await Group.create({
    name: 'Goa Trip',
    groupType: 'trip',
    location: 'Goa',
    startDate: noon('2026-12-18'),
    totalDays: 3,
    createdBy: rishi._id,
    admin: rishi._id,
    admins: [rishi._id],
    members: [rishi._id, ben._id],
  });
  const day1 = await ItineraryDay.create({
    group: group._id,
    dayNumber: 1,
    title: 'Arrival and Panaji',
    date: noon('2026-12-18'),
    createdBy: rishi._id,
    activities: [
      { time: '9:00 AM', endTime: '10:00 AM', title: 'Breakfast at the hotel', icon: 'cafe-outline' },
      { time: '11:00 AM', endTime: '12:30 PM', title: 'Panaji market', location: 'Panaji', icon: 'bag-handle-outline' },
      { time: '1:00 PM', endTime: '2:00 PM', title: 'Lunch', icon: 'restaurant-outline' },
    ],
  });
  const day2 = await ItineraryDay.create({
    group: group._id,
    dayNumber: 2,
    title: 'Beaches',
    date: noon('2026-12-19'),
    createdBy: rishi._id,
    activities: [
      { time: '4:00 PM', title: 'Baga beach', icon: 'water-outline' },
      { time: '7:30 PM', endTime: '9:00 PM', title: 'Dinner', icon: 'restaurant-outline' },
    ],
  });
  return { rishi, ben, group, day1, day2 };
};

const NO_SUGGEST = { kind: 'none', query: '', day: 0, time: '' };
const change = (fields) => ({ action: 'replace', ref: '', day: 1, toDay: 0, time: '', durationMins: 0, title: '', placeQuery: '', ...fields });
const SWAP = 'Instead of Panaji market on day 1, Burger Factory Cafe at 11';
const swapAnswer = {
  reply: 'Swapping Panaji market for Burger Factory Cafe.',
  question: '',
  changes: [change({ action: 'replace', ref: 'a2', day: 1, time: '11:00', durationMins: 150, title: 'Burger Factory Cafe', placeQuery: 'Burger Factory Cafe Panaji Goa' })],
  suggest: NO_SUGGEST,
};
const ask = (who, group, text, extra = {}) =>
  call('POST', '/assistant/text', who._id, { text, groupId: String(group._id), tz: 'Asia/Kolkata', ...extra });
const plain = (day) => JSON.parse(JSON.stringify(day.activities));

withDb('the Panaji market to Burger Factory swap: a preview, admins only, one charge, a chat line, and undo restores exactly', async () => {
  const { rishi, ben, group, day1 } = await goaTrip();
  script[SWAP] = swapAnswer;
  const before = plain(await ItineraryDay.findById(day1._id).lean());

  const res = await ask(rishi, group, SWAP, { focus: 'itinerary' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const [draft] = res.data.drafts;
  assert.equal(draft.kind, 'itinerary');
  assert.match(draft.draftId, /^d_/);
  assert.equal(draft.reply, 'Swapped Panaji market for Burger Factory Cafe on day 1 at 11:00 AM. Lunch moves to 1:30 PM.');
  assert.deepEqual(draft.suggestions, []);
  assert.deepEqual(draft.changes[0], {
    action: 'replace',
    dayId: String(day1._id),
    dayNumber: 1,
    activityId: String(day1.activities[1]._id),
    before: { title: 'Panaji market', time: '11:00' },
    after: {
      title: 'Burger Factory Cafe',
      time: '11:00',
      durationMins: 150,
      place: { placeId: 'ChIJBurgerFactoryCafe1', name: 'Burger Factory Cafe', address: '18th June Rd, Panaji, Goa 403001, India', lat: 15.4989, lng: 73.8278 },
    },
  });
  assert.deepEqual(draft.changes[1], {
    action: 'move',
    dayId: String(day1._id),
    dayNumber: 1,
    activityId: String(day1.activities[2]._id),
    before: { title: 'Lunch', time: '13:00' },
    after: { title: 'Lunch', time: '13:30', durationMins: 60 },
  });
  assert.equal(brainCalls, 0);
  assert.equal(googleCalls.length, 1);
  // The model saw the trip with refs and 24-hour times, and no names or emails.
  const facts = JSON.parse(modelCalls[0].input[0].content.replace(/^Trip \(JSON\):\n/, ''));
  assert.equal(facts.destination, 'Goa');
  assert.deepEqual(facts.tripDates, { from: '2026-12-18', to: '2026-12-20' });
  assert.deepEqual(facts.days[0].activities[1], { ref: 'a2', time: '11:00', end: '12:30', title: 'Panaji market', location: 'Panaji', done: false });
  assert.ok(!modelCalls[0].input[0].content.includes('example.test'));
  // Nothing is saved before the apply.
  assert.deepEqual(plain(await ItineraryDay.findById(day1._id).lean()), before);

  // A member who is not an admin cannot apply.
  const benAsk = await ask(ben, group, SWAP, { focus: 'itinerary' });
  const refused = await call('POST', '/assistant/commit', ben._id, { draftId: benAsk.data.drafts[0].draftId, edits: { changes: benAsk.data.drafts[0].changes } });
  assert.equal(refused.status, 403);
  assert.equal(refused.body.code, 'ITINERARY_ADMIN_ONLY');
  assert.deepEqual(plain(await ItineraryDay.findById(day1._id).lean()), before);

  const startBalance = await walletService.balanceOf(rishi._id);
  const applied = await call('POST', '/assistant/commit', rishi._id, { draftId: draft.draftId, edits: { changes: draft.changes, suggestionIds: [] } });
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  assert.equal(applied.data.created.applied, 2);
  assert.equal(applied.data.created.creditsUsed, 20);
  assert.ok(Date.parse(applied.data.created.undoUntil) > Date.now() + 23 * 60 * 60 * 1000);
  assert.equal(await walletService.balanceOf(rishi._id), startBalance - 20);

  const after = await ItineraryDay.findById(day1._id).lean();
  assert.deepEqual(
    after.activities.map((a) => [a.time, a.endTime, a.title, a.location, a.placeId]),
    [
      ['9:00 AM', '10:00 AM', 'Breakfast at the hotel', '', ''],
      ['11:00 AM', '1:30 PM', 'Burger Factory Cafe', 'Panaji, Goa', 'ChIJBurgerFactoryCafe1'],
      ['1:30 PM', '2:30 PM', 'Lunch', '', ''],
    ]
  );
  // Lunch is the same activity, moved.
  assert.equal(String(after.activities[2]._id), String(day1.activities[2]._id));
  const line = await Message.findOne({ group: group._id, type: 'system' }).sort({ createdAt: -1 }).lean();
  assert.equal(line.text, 'Rishi changed day 1: Panaji market to Burger Factory Cafe');
  assert.ok(events.some((e) => e.event === 'itinerary:updated' && e.payload.groupId === String(group._id)));

  // Applying the same draft again: gone.
  const twice = await call('POST', '/assistant/commit', rishi._id, { draftId: draft.draftId, edits: { changes: draft.changes } });
  assert.equal(twice.status, 410);
  assert.equal(await walletService.balanceOf(rishi._id), startBalance - 20);

  // Undo: Ben did not apply it and is not an admin.
  const notYours = await call('POST', `/groups/${group._id}/itinerary/undo/${draft.draftId}`, ben._id);
  assert.equal(notYours.status, 403);
  const undone = await call('POST', `/groups/${group._id}/itinerary/undo/${draft.draftId}`, rishi._id);
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.equal(undone.data.days.length, 2);
  assert.deepEqual(plain(await ItineraryDay.findById(day1._id).lean()), before, 'every field and id as it was');
  assert.equal((await Message.findOne({ group: group._id, type: 'system' }).sort({ createdAt: -1 }).lean()).text, 'Rishi undid an itinerary change');
  const again = await call('POST', `/groups/${group._id}/itinerary/undo/${draft.draftId}`, rishi._id);
  assert.equal(again.status, 404);
  assert.equal(again.body.code, 'UNDO_EXPIRED');
  assert.equal(await ItineraryUndo.countDocuments({ group: group._id }), 0);
});

withDb('a late-night party on day 2 gives real clubs from Google, and picking one adds it', async () => {
  const { rishi, group, day2 } = await goaTrip();
  const text = 'Add a late night party on day 2';
  script[text] = { reply: 'Here are some clubs for day 2.', question: '', changes: [], suggest: { kind: 'venue', query: 'nightclub', day: 2, time: '22:30' } };
  const res = await ask(rishi, group, text, { focus: 'itinerary' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const [draft] = res.data.drafts;
  assert.deepEqual(draft.changes, []);
  assert.equal(draft.reply, 'Here are some clubs for day 2.');
  assert.equal(draft.suggestions.length, 3);
  // Ranked by rating and how many people rated it.
  assert.deepEqual(draft.suggestions.map((s) => s.title), ['LPK Waterfront', "Tito's", 'Club Cubana']);
  const [top] = draft.suggestions;
  assert.equal(top.id, 's1');
  assert.equal(top.kind, 'venue');
  assert.equal(top.dayNumber, 2);
  assert.equal(top.when, '2026-12-19T22:30:00+05:30');
  assert.equal(top.place.placeId, 'ChIJLPLoungeGoa00001');
  assert.match(top.url, /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=LPK%20Waterfront&query_place_id=ChIJLPLoungeGoa00001$/);
  assert.equal(top.imageUrl, null);
  assert.match(top.why, /^Fits after your 7:30 PM Dinner\. Rated 4\.2 on Google \(21,000 reviews\)$/);
  assert.equal(top.changes[0].action, 'add');
  assert.equal(top.changes[0].after.time, '22:30');
  assert.equal(googleCalls[0].textQuery, 'nightclub in Goa');
  assert.equal(googleCalls[0].pageSize, 10);

  const applied = await call('POST', '/assistant/commit', rishi._id, { draftId: draft.draftId, edits: { changes: [], suggestionIds: ['s1'] } });
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  const after = await ItineraryDay.findById(day2._id).lean();
  assert.deepEqual(after.activities.map((a) => [a.time, a.title, a.icon]), [
    ['4:00 PM', 'Baga beach', 'water-outline'],
    ['7:30 PM', 'Dinner', 'restaurant-outline'],
    ['10:30 PM', 'LPK Waterfront', 'musical-notes-outline'],
  ]);
  assert.equal((await Message.findOne({ group: group._id, type: 'system' }).sort({ createdAt: -1 }).lean()).text, 'Rishi changed day 2: added LPK Waterfront');

  // A suggestion id that was not offered is refused.
  const res2 = await ask(rishi, group, text, { focus: 'itinerary' });
  const bad = await call('POST', '/assistant/commit', rishi._id, { draftId: res2.data.drafts[0].draftId, edits: { changes: [], suggestionIds: ['s9'] } });
  assert.equal(bad.status, 400);
});

withDb('a concert query gives only in-date events with their links, cached; with none it says so', async () => {
  const { rishi, group } = await goaTrip();
  const text = 'Any concert while we are there?';
  script[text] = { reply: 'Looking for concerts.', question: '', changes: [], suggest: { kind: 'event', query: 'concert', day: 0, time: '' } };
  eventsAnswer = {
    data: {
      events: [
        { title: 'Indie Night with The Local Train', category: 'concert', start: '2026-12-19T21:00', venue: 'Hilltop', area: 'Vagator', url: 'https://insider.in/local-train-goa', imageUrl: '' },
        { title: 'Arijit Singh Live', category: 'concert', start: '2026-12-28T19:00', venue: '', area: '', url: 'https://insider.in/arijit', imageUrl: '' },
        { title: 'Flea market', category: 'market', start: '2026-12-18', venue: '', area: '', url: 'https://insider.in/flea', imageUrl: '' },
      ],
    },
    sources: ['https://insider.in/goa-events'],
    usage: {},
  };
  const res = await ask(rishi, group, text, { focus: 'itinerary' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const { suggestions } = res.data.drafts[0];
  assert.deepEqual(suggestions.map((s) => [s.kind, s.title, s.dayNumber, s.when, s.url]), [
    ['event', 'Indie Night with The Local Train', 2, '2026-12-19T21:00:00+05:30', 'https://insider.in/local-train-goa'],
  ]);
  assert.equal(eventCalls, 1);
  // The same city and dates within 6 hours: from the cache.
  await ask(rishi, group, text, { focus: 'itinerary' });
  assert.equal(eventCalls, 1);

  // Another trip with nothing on.
  const other = await goaTrip();
  await Group.updateOne({ _id: other.group._id }, { $set: { location: 'Panaji' } });
  eventsAnswer = { data: { events: [] }, sources: [], usage: {} };
  const none = await ask(other.rishi, await Group.findById(other.group._id), text, { focus: 'itinerary' });
  assert.deepEqual(none.data.drafts[0].suggestions, []);
  assert.equal(none.data.drafts[0].reply, "I couldn't find any concert in Panaji during your trip.");
});

withDb('"Which market?" then a spoken answer continues the same conversation', async () => {
  const { rishi, group } = await goaTrip();
  const first = 'Swap the market for a cafe';
  script[first] = { reply: '', question: 'Which market, Panaji market or the Mapusa one?', changes: [], suggest: NO_SUGGEST };
  const asked = await ask(rishi, group, first, { focus: 'itinerary' });
  const [q] = asked.data.drafts;
  assert.equal(q.reply, 'Which market, Panaji market or the Mapusa one?');
  assert.deepEqual(q.changes, []);
  assert.deepEqual(q.suggestions, []);
  assert.equal(asked.data.question, 'Which market, Panaji market or the Mapusa one?');

  // The answer is spoken, with no focus: the follow-up id is enough.
  const spoken = 'Panaji wala, Burger Factory Cafe';
  script[spoken] = (body) => {
    // The earlier turn is there.
    assert.deepEqual(body.input.map((m) => m.role), ['developer', 'user', 'assistant', 'user']);
    assert.equal(body.input[1].content, first);
    return swapAnswer;
  };
  speech.outside.post = async () => ({ status: 200, body: { text: spoken, languages: [{ code: 'hi' }], usage: { type: 'duration', seconds: 2 } } });
  const buf = Buffer.alloc(200);
  buf.write('ftypM4A ', 4);
  buf.write('mvhd', 40);
  buf.writeUInt32BE(1000, 56);
  buf.writeUInt32BE(2000, 60);
  const form = new FormData();
  form.append('audio', new Blob([buf], { type: 'audio/m4a' }), 'answer.m4a');
  form.append('groupId', String(group._id));
  form.append('tz', 'Asia/Kolkata');
  form.append('followUpId', q.draftId);
  const res = await call('POST', '/assistant/voice', rishi._id, form);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.data.transcript, spoken);
  assert.equal(res.data.drafts[0].changes[0].after.title, 'Burger Factory Cafe');
  // The question's draft is used up; the new one carries on.
  assert.notEqual(res.data.drafts[0].draftId, q.draftId);
  const stale = await call('POST', '/assistant/commit', rishi._id, { draftId: q.draftId, edits: {} });
  assert.equal(stale.status, 410);
});

withDb('without the focus a clear itinerary request on a trip still goes to the itinerary', async () => {
  const { rishi, group } = await goaTrip();
  script[SWAP] = swapAnswer;
  const res = await ask(rishi, group, SWAP);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.data.drafts[0].kind, 'itinerary');
  assert.equal(brainCalls, 0);
  await assistant._settled();
  const log = await AssistantLog.findOne({ user: rishi._id }).lean();
  assert.deepEqual(log.kinds, ['itinerary']);
  assert.equal(log.charged, false, 'asking is free');
});

withDb('without credits for the apply the member is told before any preview; asking is otherwise free', async () => {
  const { rishi, group } = await goaTrip();
  script[SWAP] = swapAnswer;
  await WalletSettings.updateOne({ key: 'wallet' }, { $set: { 'prices.aiItinerary': 100000 } });
  try {
    const res = await ask(rishi, group, SWAP, { focus: 'itinerary' });
    assert.equal(res.status, 402);
    assert.equal(res.body.code, 'NO_CREDITS');
    assert.equal(res.body.feature, 'ai_itinerary');
    assert.equal(modelCalls.length, 0, 'OpenAI was not asked');
  } finally {
    await WalletSettings.updateOne({ key: 'wallet' }, { $set: { 'prices.aiItinerary': 20 } });
  }
});

withDb('a change to an activity someone deleted since is skipped; with nothing left it is refused and not charged', async () => {
  const { rishi, group, day1 } = await goaTrip();
  script[SWAP] = swapAnswer;
  const res = await ask(rishi, group, SWAP, { focus: 'itinerary' });
  await ItineraryDay.updateOne({ _id: day1._id }, { $set: { activities: [] } });
  const startBalance = await walletService.balanceOf(rishi._id);
  const out = await call('POST', '/assistant/commit', rishi._id, { draftId: res.data.drafts[0].draftId, edits: { changes: res.data.drafts[0].changes } });
  assert.equal(out.status, 409);
  assert.equal(out.body.code, 'ITINERARY_OUT_OF_DATE');
  assert.equal(await walletService.balanceOf(rishi._id), startBalance);
});
