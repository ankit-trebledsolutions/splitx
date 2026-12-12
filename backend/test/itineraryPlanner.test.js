require('../testkit/safeEnv');

/**
 * The smart itinerary planner (Rishi's brief, 12 Dec 2026): whole days through
 * Tell Daizo (add a day, remove a day, plan the trip again), the 202 job the
 * app waits on, applying a plan in one go and undoing it, and the rules the
 * code checks every planned day against.
 *
 * OpenAI (the understanding step, the web research, the planning), Google
 * Places and Google Routes are stand-ins that answer from a script: these
 * tests check what the server does around them, not how well a model plans.
 * Nothing leaves this machine. The database tests need MongoDB on
 * 127.0.0.1:27017 (skipped otherwise).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);

const app = require('../src/app');
const voice = require('../src/services/itineraryVoice.service');
const planner = require('../src/services/itineraryPlanner.service');
const dayPlans = require('../src/services/itineraryDayPlan.service');
const rules = require('../src/services/itineraryRules');
const travel = require('../src/services/travel.service');
const tripEvents = require('../src/services/tripEvents.service');
const google = require('../src/services/googlePlaces.service');
const places = require('../src/services/places.service');
const assistant = require('../src/services/assistant.service');
const realtime = require('../src/realtime/socket');
const { sunsetMinutes } = require('../src/utils/sunset');
const User = require('../src/models/User');
const Group = require('../src/models/Group');
const Message = require('../src/models/Message');
const ItineraryDay = require('../src/models/ItineraryDay');
const ItineraryUndo = require('../src/models/ItineraryUndo');
const WalletSettings = require('../src/models/WalletSettings');
const WebSearchCache = require('../src/models/WebSearchCache');

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_itinerary_planner';
const KEY = 'AIzaTestOnlyKey0123456789abcdefghijklmno';
let db = false;
let server;
let base;

// ---- Pure rules ----------------------------------------------------------------

test('sunset: real places and dates, and none where the sun does not set', () => {
  const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  assert.equal(hhmm(sunsetMinutes({ lat: 15.518, lng: 73.762, isoDate: '2026-12-19', offsetMinutes: 330 })), '18:08');
  assert.equal(hhmm(sunsetMinutes({ lat: 28.61, lng: 77.21, isoDate: '2026-06-21', offsetMinutes: 330 })), '19:22');
  assert.equal(sunsetMinutes({ lat: 69.65, lng: 18.96, isoDate: '2026-12-21', offsetMinutes: 60 }), null);
});

test('drive estimate: rounded up to 5 minutes, slower in town', () => {
  const candolim = { lat: 15.518, lng: 73.762 };
  const baga = { lat: 15.5553, lng: 73.7517 };
  const minutes = travel.estimateMinutes(candolim, baga);
  assert.equal(minutes % 5, 0);
  assert.ok(minutes >= 10 && minutes <= 25, `Candolim to Baga took ${minutes} min`);
  assert.equal(travel.roundUp(11), 15);
});

const act = (fields) => ({ key: fields.title, kind: 'sight', start: null, durationMins: 60, travelMins: 0, untilSunset: false, named: false, place: null, ...fields });
const NORTH = { lat: 15.55, lng: 73.76 };
const SOUTH = { lat: 15.01, lng: 74.02 };

test('rules: overlaps with the drive, both ends of Goa, odd times and too many stops are problems', () => {
  const day = {
    dayNumber: 3,
    isoDate: '2026-12-20',
    weekday: 0,
    sunset: 18 * 60 + 9,
    activities: [
      act({ title: 'Breakfast', kind: 'breakfast', start: 11 * 60, durationMins: 60, place: { ...NORTH } }),
      act({ title: 'Fort', start: 11 * 60 + 30, durationMins: 60, travelMins: 15, place: { ...NORTH } }),
      act({ title: 'Palolem', kind: 'beach', start: 14 * 60, durationMins: 90, travelMins: 15, place: { ...SOUTH } }),
      act({ title: 'Club', kind: 'club', start: 20 * 60, durationMins: 120, travelMins: 15, place: { ...NORTH } }),
    ],
  };
  const codes = rules.checkDay(day).map((p) => p.code);
  assert.ok(codes.includes('OVERLAP'), codes.join());
  assert.ok(codes.includes('FAR'), codes.join());
  assert.ok(codes.includes('TIME'), codes.join());

  const busy = { ...day, activities: Array.from({ length: 8 }, (_, i) => act({ title: `Stop ${i}`, start: 8 * 60 + i * 90, durationMins: 60, place: { ...NORTH } })) };
  assert.ok(rules.checkDay(busy).some((p) => p.code === 'TOO_MANY'));
});

test('rules: fixing a day ends "until sunset" at sunset, pushes overlaps past the drive and keeps six stops', () => {
  const day = {
    dayNumber: 1,
    isoDate: '2026-12-19',
    weekday: 6,
    sunset: 18 * 60 + 8,
    activities: [
      act({ title: 'Beach', kind: 'beach', start: 15 * 60, durationMins: 60, untilSunset: true, place: { ...NORTH } }),
      act({ title: 'Dinner', kind: 'dinner', start: 18 * 60, durationMins: 90, travelMins: 20, place: { ...NORTH } }),
      ...Array.from({ length: 6 }, (_, i) => act({ title: `Extra ${i}`, start: 21 * 60 + i * 10, durationMins: 5, place: { ...NORTH } })),
    ],
  };
  const { day: fixed, dropped } = rules.fixDay(day);
  const beach = fixed.activities.find((a) => a.title === 'Beach');
  const dinner = fixed.activities.find((a) => a.title === 'Dinner');
  assert.equal(beach.start + beach.durationMins, 18 * 60 + 8);
  assert.ok(dinner.start >= 18 * 60 + 8 + 20, `dinner at ${dinner.start}`);
  assert.equal(dinner.start % 5, 0);
  assert.ok(fixed.activities.length <= rules.MAX_STOPS);
  assert.ok(dropped.length >= 2);
  assert.ok(fixed.activities.some((a) => a.title === 'Dinner'), 'meals stay');
});

test('research: a place counts once per website the search really read, most recommended first', () => {
  const merged = planner.mergeResearch([
    {
      sources: ['https://www.tripadvisor.in/a', 'https://holidify.com/b', 'https://thrillophilia.com/c'],
      data: {
        places: [
          { name: 'Candolim Beach', area: 'Candolim', category: 'beach', famousFor: 'quiet sand', urls: ['https://www.tripadvisor.in/x', 'https://holidify.com/y'] },
          { name: "Britto's", area: 'Baga', category: 'food', famousFor: 'seafood', urls: ['https://thrillophilia.com/z'] },
          { name: 'Made Up Shack', area: 'Baga', category: 'food', famousFor: '', urls: ['https://not-read.example/q'] },
        ],
      },
    },
    { sources: ['https://www.lonelyplanet.com/p'], data: { places: [{ name: 'britto’s', area: 'Baga', category: 'food', famousFor: '', urls: ['https://www.lonelyplanet.com/p'] }] } },
  ]);
  assert.deepEqual(
    merged.map((m) => [m.name, m.mentions]),
    [
      ['Candolim Beach', 2],
      ["Britto's", 2],
    ]
  );
});

test('a day number after the last day means adding days, never a question', () => {
  const days = [{ dayNumber: 1 }, { dayNumber: 2 }];
  const group = { totalDays: 2 };
  const raw = (fields) => ({ kind: 'none', days: [], count: 0, wishes: '', style: 'general', named: [], ...fields });
  assert.equal(dayPlans.readDayPlan(raw({}), { days, group }), null);
  assert.equal(dayPlans.readDayPlan(raw({ kind: 'add_days', days: [3] }), { days, group }).add, 1);
  assert.equal(dayPlans.readDayPlan(raw({ kind: 'add_days', count: 2 }), { days, group }).add, 2);
  assert.equal(dayPlans.readDayPlan(raw({ kind: 'add_days', days: [5] }), { days, group }).add, 3);
  const replan = dayPlans.readDayPlan(raw({ kind: 'replan_days', days: [1, 3] }), { days, group });
  assert.deepEqual([replan.replan, replan.add], [[1], 1]);
  assert.deepEqual(dayPlans.readDayPlan(raw({ kind: 'remove_days', days: [2, 9] }), { days, group }).remove, [2]);
  assert.equal(dayPlans.readDayPlan(raw({ kind: 'remove_days', days: [9] }), { days, group }), null);
  assert.equal(dayPlans.readDayPlan(raw({ kind: 'plan_trip', count: 4 }), { days, group }).tripLength, 4);
  assert.equal(dayPlans.readDayPlan(raw({ kind: 'plan_trip' }), { days, group }).tripLength, 2);
});

test('chat lines say what changed', () => {
  assert.equal(dayPlans.chatLineOf('Rishi', { kind: 'add_days', added: [3], replanned: [] }), 'Rishi added day 3 to the itinerary');
  assert.equal(dayPlans.chatLineOf('Rishi', { kind: 'replan_days', added: [], replanned: [2] }), 'Rishi changed day 2');
  assert.equal(dayPlans.chatLineOf('Rishi', { kind: 'plan_trip' }), 'Rishi planned the whole trip again');
  assert.equal(dayPlans.chatLineOf('Rishi', { kind: 'remove_days' }, [2]), 'Rishi removed day 2 from the itinerary');
  assert.equal(dayPlans.chatLineOf('Rishi', { kind: 'add_days', added: [3, 4], replanned: [] }), 'Rishi added days 3 and 4 to the itinerary');
});

test('Plan with AI: the trip style comes from the notes first, then who is travelling', () => {
  assert.equal(planner.styleFromPrefs({ travellers: 'friends', notes: "It's a bachelor party" }), 'bachelor');
  assert.equal(planner.styleFromPrefs({ travellers: 'couple', notes: '' }), 'couple');
  assert.equal(planner.styleFromPrefs({ travellers: 'family_kids' }), 'kids');
});

// ---- Through the routes ------------------------------------------------------------

const sign = (userId) => jwt.sign({ sub: String(userId) }, env.jwtSecret, { expiresIn: '1h' });
const call = async (method, url, userId, body) => {
  const res = await fetch(`${base}/api/v1${url}`, {
    method,
    headers: { Authorization: `Bearer ${sign(userId)}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json, data: json?.data };
};

// Google: answers by the words searched for.
const DAILY = { periods: Array.from({ length: 7 }, (_, d) => ({ open: { day: d, hour: 0, minute: 0 }, close: { day: d, hour: 23, minute: 59 } })) };
const spot = (id, name, address, lat, lng, extra = {}) => ({
  id,
  displayName: { text: name },
  formattedAddress: address,
  location: { latitude: lat, longitude: lng },
  businessStatus: 'OPERATIONAL',
  utcOffsetMinutes: 330,
  ...extra,
});
const GOOGLE = {
  candolim: spot('ChIJCandolimBeach0001', 'Candolim Beach', 'Candolim, Goa 403515, India', 15.518, 73.762, { rating: 4.5, userRatingCount: 22000 }),
  deltin: spot('ChIJDeltinRoyale00001', 'Deltin Royale', 'Mandovi River, Panaji, Goa 403001, India', 15.4989, 73.8302, { rating: 4.1, userRatingCount: 30000, regularOpeningHours: DAILY }),
  tito: spot('ChIJTitosLane0000001', "Tito's Lane", "Tito's Lane, Baga, Goa 403516, India", 15.5553, 73.7517, { rating: 4.2, userRatingCount: 15000 }),
  britto: spot('ChIJBrittos000000001', "Britto's", 'Baga Beach, Baga, Goa 403516, India', 15.5566, 73.7514, { rating: 4.3, userRatingCount: 30000, regularOpeningHours: DAILY }),
  shady: spot('ChIJShadyShack000001', 'Shady Shack', 'Calangute, Goa 403516, India', 15.544, 73.755, { rating: 3.6, userRatingCount: 800 }),
  aguada: spot('ChIJFortAguada000001', 'Fort Aguada', 'Candolim, Goa 403515, India', 15.4925, 73.7735, { rating: 4.4, userRatingCount: 60000, regularOpeningHours: DAILY }),
};
const SITES = ['https://www.tripadvisor.in/goa', 'https://www.holidify.com/goa', 'https://www.thrillophilia.com/goa', 'https://www.lonelyplanet.com/goa', 'https://www.makemytrip.com/goa'];
const RESEARCH = {
  sights: [
    { name: 'Candolim Beach', area: 'Candolim', category: 'beach', famousFor: 'calm sand and sunsets', urls: SITES.slice(0, 3) },
    { name: 'Fort Aguada', area: 'Candolim', category: 'sight', famousFor: 'the old lighthouse', urls: SITES.slice(1, 4) },
  ],
  food: [
    { name: "Britto's", area: 'Baga', category: 'food', famousFor: 'seafood on the sand', urls: SITES.slice(0, 5) },
    { name: 'Deltin Royale', area: 'Panaji', category: 'nightlife', famousFor: 'the river casino', urls: SITES.slice(2, 5) },
    { name: 'Shady Shack', area: 'Calangute', category: 'food', famousFor: '', urls: SITES.slice(0, 2) },
  ],
};

let understanding = {};
let planAnswers = [];
let modelCalls = { understand: 0, research: 0, plan: 0 };
let routeCalls = 0;
let events = [];
const saved = {};

const factsOf = (body) => JSON.parse(body.input[0].content.replace(/^Trip \(JSON\):\n/, ''));
const jsonResponse = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const stub = () => {
  understanding = {};
  planAnswers = [];
  modelCalls = { understand: 0, research: 0, plan: 0 };
  routeCalls = 0;
  events = [];
  Object.assign(saved, {
    voice: voice.outside.respond,
    planner: planner.outside.respond,
    events: tripEvents.outside.respond,
    fetch: google.outside.fetch,
    routes: travel.outside.fetch,
    geocode: places.geocodeDestination,
    emit: realtime.emitToGroup,
    openaiKey: env.openai.apiKey,
    googleKey: env.googlePlaces.apiKey,
  });
  env.openai.apiKey = 'sk-test-0123456789abcdef';
  env.googlePlaces.apiKey = KEY;
  voice.outside.respond = async (body) => {
    modelCalls.understand += 1;
    const text = body.input.at(-1).content;
    const answer = understanding[text];
    if (!answer) throw new Error(`no scripted answer for "${text}"`);
    return { data: answer, usage: { inputTokens: 900, outputTokens: 120 }, aiModel: body.model };
  };
  planner.outside.respond = async (body) => {
    const name = body.text.format.name;
    if (name === 'trip_research') {
      modelCalls.research += 1;
      const focus = body.input.includes('restaurants') ? 'food' : 'sights';
      return { data: { places: RESEARCH[focus] }, sources: SITES, usage: { inputTokens: 3000, outputTokens: 600 }, aiModel: body.model };
    }
    if (name === 'named_places') return { data: { named: [] }, usage: { inputTokens: 100, outputTokens: 20 }, aiModel: body.model };
    modelCalls.plan += 1;
    const next = planAnswers.shift();
    if (!next) throw new Error('no scripted plan left');
    return { data: next(factsOf(body), body), usage: { inputTokens: 5000, outputTokens: 1500 }, aiModel: body.model };
  };
  tripEvents.outside.respond = async () => ({ data: { events: [] }, sources: [] });
  google.outside.fetch = async (url, init) => {
    if (!init.body) {
      // Opening hours of one place.
      const id = decodeURIComponent(String(url).split('/v1/places/')[1].split('?')[0]);
      const found = Object.values(GOOGLE).find((p) => p.id === id);
      return jsonResponse(found ? 200 : 404, found ?? { error: { message: 'not found' } });
    }
    // By the name, the part before the first comma.
    const words = JSON.parse(init.body).textQuery.toLowerCase().split(',')[0];
    const found = Object.entries(GOOGLE).find(([word]) => words.includes(word))?.[1];
    return jsonResponse(200, { places: found ? [found] : [] });
  };
  travel.outside.fetch = async () => {
    routeCalls += 1;
    return jsonResponse(200, [{ originIndex: 0, destinationIndex: 0, duration: '840s', condition: 'ROUTE_EXISTS' }]);
  };
  places.geocodeDestination = async () => ({ placeId: 'geo-goa', name: 'Goa', formatted: 'Goa, India', lat: 15.3, lon: 74.1, bbox: [73.6, 14.9, 74.3, 15.8] });
  realtime.emitToGroup = (groupId, event) => events.push(event);
  google.resetBreaker();
  travel.resetForTests();
};
const unstub = () => {
  voice.outside.respond = saved.voice;
  planner.outside.respond = saved.planner;
  tripEvents.outside.respond = saved.events;
  google.outside.fetch = saved.fetch;
  travel.outside.fetch = saved.routes;
  places.geocodeDestination = saved.geocode;
  realtime.emitToGroup = saved.emit;
  env.openai.apiKey = saved.openaiKey;
  env.googlePlaces.apiKey = saved.googleKey;
  google.resetBreaker();
  travel.resetForTests();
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
    console.log(`itineraryPlanner database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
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
  return User.create({ name, email: `planner${n}@example.test`, password: 'Passw0rd!x', emailVerified: true });
};
const noon = (iso) => new Date(`${iso}T06:30:00Z`);

const goaTrip = async ({ days = 2 } = {}) => {
  const rishi = await makeUser('Rishi');
  const ben = await makeUser('Ben');
  const group = await Group.create({
    name: 'Goa Trip',
    description: 'Bachelor party for Ben',
    groupType: 'trip',
    location: 'Goa',
    startDate: noon('2026-12-18'),
    totalDays: days,
    createdBy: rishi._id,
    admin: rishi._id,
    admins: [rishi._id],
    members: [rishi._id, ben._id],
  });
  const titles = ['Arrival and Panaji', 'Beaches', 'Old Goa'];
  for (let i = 0; i < days; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await ItineraryDay.create({
      group: group._id,
      dayNumber: i + 1,
      title: titles[i],
      date: noon(`2026-12-${18 + i}`),
      createdBy: rishi._id,
      activities: [
        { time: '9:00 AM', endTime: '10:00 AM', title: `Breakfast ${i + 1}`, icon: 'cafe-outline' },
        { time: '11:00 AM', endTime: '12:30 PM', title: `Sight ${i + 1}`, icon: 'camera-outline' },
      ],
    });
  }
  return { rishi, ben, group };
};

const dayPlanOf = (fields) => ({ kind: 'none', days: [], count: 0, wishes: '', style: 'general', named: [], ...fields });
const understood = (dayPlan, reply = '') => ({
  reply,
  question: '',
  changes: [],
  suggest: { kind: 'none', query: '', day: 0, time: '' },
  dayPlan,
});
const ask = (who, group, text) => call('POST', '/assistant/text', who._id, { text, groupId: String(group._id), tz: 'Asia/Kolkata', focus: 'itinerary' });

const waitForJob = async (who, jobId) => {
  for (let i = 0; i < 100; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    const res = await call('GET', `/assistant/jobs/${jobId}`, who._id);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    if (res.data.status !== 'working') return res.data;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('the job never finished');
};

const idOfName = (facts, name) => {
  const hit = [...facts.named, ...facts.candidates].find((p) => p.name.toLowerCase().includes(name.toLowerCase()));
  return hit ? hit.id : '';
};

const DAY3 = "Add a day 3 with Candolim beach until sunset, then Deltin casino and Tito's Lane at night";

withDb('"add a day 3": researched places, real drive times, sunset, a 202 job, one charge, a chat line, and undo', async () => {
  const { rishi, ben, group } = await goaTrip();
  understanding[DAY3] = understood(
    dayPlanOf({
      kind: 'add_days',
      days: [3],
      count: 1,
      wishes: "Candolim beach until sunset, then Deltin casino and Tito's Lane at night",
      style: 'bachelor',
      named: ['Candolim Beach Goa', 'Deltin Royale casino Panaji Goa', "Tito's Lane Baga Goa"],
    })
  );
  let firstFacts;
  planAnswers.push((facts) => {
    firstFacts = facts;
    return {
      reply: "Added day 3 with Candolim beach until sunset, Deltin Royale and Tito's Lane.",
      question: '',
      days: [
        {
          dayNumber: 3,
          title: 'Beach and casino night',
          activities: [
            { title: "Breakfast at Britto's", kind: 'breakfast', time: '09:00', durationMins: 60, pick: idOfName(facts, 'britto'), untilSunset: false, why: 'Famous seafood shack on Baga beach' },
            { title: 'Candolim Beach', kind: 'beach', time: '10:30', durationMins: 120, pick: idOfName(facts, 'candolim'), untilSunset: true, why: 'Calm sand and a great sunset' },
            { title: 'Deltin Royale', kind: 'casino', time: '19:30', durationMins: 150, pick: idOfName(facts, 'deltin'), untilSunset: false, why: 'The river casino' },
            { title: "Tito's Lane", kind: 'club', time: '22:30', durationMins: 180, pick: idOfName(facts, 'tito'), untilSunset: false, why: "Goa's busiest party street" },
          ],
        },
      ],
    };
  });

  const asked = await ask(rishi, group, DAY3);
  assert.equal(asked.status, 202, JSON.stringify(asked.body));
  assert.match(asked.data.jobId, /^j_/);

  // Someone else cannot read the job.
  assert.equal((await call('GET', `/assistant/jobs/${asked.data.jobId}`, ben._id)).status, 404);

  const job = await waitForJob(rishi, asked.data.jobId);
  assert.equal(job.status, 'done', job.message);
  const draft = job.result.drafts[0];
  assert.equal(draft.kind, 'itinerary');
  assert.equal(draft.scope, 'days');
  assert.deepEqual(draft.trip, { days: 3, startDate: '2026-12-18', endDate: '2026-12-20' });
  assert.deepEqual(draft.removedDays, []);
  assert.equal(draft.days.length, 1);
  const day3 = draft.days[0];
  assert.deepEqual([day3.dayNumber, day3.date, day3.status], [3, '2026-12-20', 'new']);
  assert.deepEqual(day3.activities.map((a) => a.title), ["Breakfast at Britto's", 'Candolim Beach', 'Deltin Royale', "Tito's Lane"]);
  assert.ok(day3.activities.every((a) => a.status === 'new' && a.activityId === ''));
  assert.deepEqual(day3.activities.map((a) => a.travelMins), [0, 15, 15, 15]);
  assert.equal(day3.activities[1].place.name, 'Candolim Beach');
  assert.equal(day3.activities[0].why, 'Famous seafood shack on Baga beach');
  // The beach ends at that day's real sunset.
  const sunset = sunsetMinutes({ lat: 15.518, lng: 73.762, isoDate: '2026-12-20', offsetMinutes: 330 });
  assert.equal(10 * 60 + 30 + day3.activities[1].durationMins, sunset);
  // Older builds still get a list of changes.
  assert.ok(draft.changes.length >= 4 && draft.changes.every((c) => c.action === 'add'));

  // What the model was given: the group, the trip, the visited places, and checked candidates only.
  assert.equal(firstFacts.trip.days, 3);
  assert.equal(firstFacts.trip.groupName, 'Goa Trip');
  assert.equal(firstFacts.trip.description, 'Bachelor party for Ben');
  assert.match(firstFacts.targets[0].sunset, /^18:0\d$/);
  assert.ok(firstFacts.visited.includes('Sight 1'));
  assert.ok(!firstFacts.candidates.some((c) => c.name === 'Shady Shack'), 'under 4.0 stars is dropped');
  assert.equal(firstFacts.candidates.find((c) => c.name === "Britto's").famous, true);
  assert.equal(modelCalls.research, 2);
  assert.equal(modelCalls.plan, 1, 'a plan with no problems is not sent back');
  assert.ok(routeCalls >= 3);

  // Research is kept a week, without Google's ratings or hours.
  const cached = await WebSearchCache.findOne({ key: 'places|goa|bachelor' }).lean();
  assert.ok(cached && cached.expiresAt > new Date(Date.now() + 6 * 24 * 3600 * 1000));
  assert.ok(cached.results.every((c) => c.live === undefined && c.rating === undefined && c.hours === undefined));

  // A draft is only for the person who asked for it.
  const notTheirs = await call('POST', '/assistant/commit', ben._id, { draftId: draft.draftId });
  assert.equal(notTheirs.status, 410);

  const applied = await call('POST', '/assistant/commit', rishi._id, { draftId: draft.draftId, edits: { changes: [] } });
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  assert.equal(applied.data.created.creditsUsed, 20);
  assert.deepEqual(applied.data.created.trip, { days: 3, startDate: '2026-12-18', endDate: '2026-12-20' });
  const days = await ItineraryDay.find({ group: group._id }).sort({ dayNumber: 1 }).lean();
  assert.deepEqual(days.map((d) => d.dayNumber), [1, 2, 3]);
  assert.equal(days[2].title, 'Beach and casino night');
  assert.deepEqual(days[2].activities.map((a) => a.time), ['9:00 AM', '10:30 AM', '7:30 PM', '10:30 PM']);
  assert.equal(days[2].activities[1].placeId, 'ChIJCandolimBeach0001');
  assert.equal(days[2].activities[1].icon, 'water-outline');
  assert.equal(days[2].date.toISOString().slice(0, 10), '2026-12-20');
  assert.equal((await Group.findById(group._id).lean()).totalDays, 3);
  const line = await Message.findOne({ group: group._id, type: 'system' }).sort({ createdAt: -1 }).lean();
  assert.equal(line.text, 'Rishi added day 3 to the itinerary');
  assert.ok(events.includes('itinerary:updated') && events.includes('group:changed'));

  const undone = await call('POST', `/groups/${group._id}/itinerary/undo/${draft.draftId}`, rishi._id);
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.deepEqual((await ItineraryDay.find({ group: group._id }).lean()).map((d) => d.dayNumber).sort(), [1, 2]);
  assert.equal((await Group.findById(group._id).lean()).totalDays, 2);
  assert.equal(await ItineraryUndo.countDocuments({ group: group._id }), 0);
});

withDb('a plan that breaks the rules goes back to the model once with the problems', async () => {
  const { rishi, group } = await goaTrip();
  understanding['Plan day 2 again'] = understood(dayPlanOf({ kind: 'replan_days', days: [2], style: 'friends' }));
  let problemsSent = null;
  planAnswers.push((facts) => ({
    reply: 'Planned day 2 again.',
    question: '',
    days: [
      {
        dayNumber: 2,
        title: 'Forts and beaches',
        activities: [
          { title: 'Fort Aguada', kind: 'sight', time: '10:00', durationMins: 90, pick: idOfName(facts, 'aguada'), untilSunset: false, why: 'Old lighthouse' },
          { title: "Lunch at Britto's", kind: 'lunch', time: '10:30', durationMins: 60, pick: idOfName(facts, 'britto'), untilSunset: false, why: 'Seafood' },
        ],
      },
    ],
  }));
  planAnswers.push((facts, body) => {
    problemsSent = body.input.at(-1).content;
    return {
      reply: 'Planned day 2 again.',
      question: '',
      days: [
        {
          dayNumber: 2,
          title: 'Forts and beaches',
          activities: [
            { title: 'Fort Aguada', kind: 'sight', time: '10:00', durationMins: 90, pick: idOfName(facts, 'aguada'), untilSunset: false, why: 'Old lighthouse' },
            { title: "Lunch at Britto's", kind: 'lunch', time: '13:00', durationMins: 60, pick: idOfName(facts, 'britto'), untilSunset: false, why: 'Seafood' },
          ],
        },
      ],
    };
  });

  const asked = await ask(rishi, group, 'Plan day 2 again');
  assert.equal(asked.status, 202);
  const job = await waitForJob(rishi, asked.data.jobId);
  assert.equal(job.status, 'done', job.message);
  assert.equal(modelCalls.plan, 2);
  assert.match(problemsSent, /problems/);
  assert.match(problemsSent, /Day 2/);
  const day2 = job.result.drafts[0].days[0];
  assert.equal(day2.status, 'replaced');
  assert.deepEqual(day2.activities.map((a) => a.time), ['10:00', '13:00']);

  const applied = await call('POST', '/assistant/commit', rishi._id, { draftId: job.result.drafts[0].draftId });
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  const line = await Message.findOne({ group: group._id, type: 'system' }).sort({ createdAt: -1 }).lean();
  assert.equal(line.text, 'Rishi changed day 2');
  assert.equal((await Group.findById(group._id).lean()).totalDays, 2, 'the trip keeps its length');
});

withDb('"remove day 2": no AI planning, later days move up, the trip gets shorter, and undo puts it all back', async () => {
  const { rishi, ben, group } = await goaTrip({ days: 3 });
  understanding['Remove day 2'] = understood(dayPlanOf({ kind: 'remove_days', days: [2] }));
  const before = await ItineraryDay.find({ group: group._id }).sort({ dayNumber: 1 }).lean();

  // A member who is not an admin can see the plan but not apply it.
  const benAsk = await ask(ben, group, 'Remove day 2');
  assert.equal(benAsk.status, 200);
  const refused = await call('POST', '/assistant/commit', ben._id, { draftId: benAsk.data.drafts[0].draftId });
  assert.equal(refused.status, 403);
  assert.equal(refused.body.code, 'ITINERARY_ADMIN_ONLY');
  assert.equal(await ItineraryDay.countDocuments({ group: group._id }), 3);

  const asked = await ask(rishi, group, 'Remove day 2');
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  assert.equal(modelCalls.plan, 0);
  assert.equal(modelCalls.research, 0);
  const draft = asked.data.drafts[0];
  assert.deepEqual(draft.removedDays, [2]);
  assert.deepEqual(draft.trip, { days: 2, startDate: '2026-12-18', endDate: '2026-12-19' });
  assert.deepEqual(draft.days.map((d) => [d.dayNumber, d.title, d.date]), [[2, 'Old Goa', '2026-12-19']]);
  assert.match(draft.reply, /Removing day 2\. Day 3 becomes day 2, and the trip becomes 2 days\./);

  const applied = await call('POST', '/assistant/commit', rishi._id, { draftId: draft.draftId });
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  const after = await ItineraryDay.find({ group: group._id }).sort({ dayNumber: 1 }).lean();
  assert.deepEqual(after.map((d) => [d.dayNumber, d.title, d.date.toISOString().slice(0, 10)]), [
    [1, 'Arrival and Panaji', '2026-12-18'],
    [2, 'Old Goa', '2026-12-19'],
  ]);
  assert.equal((await Group.findById(group._id).lean()).totalDays, 2);
  const line = await Message.findOne({ group: group._id, type: 'system' }).sort({ createdAt: -1 }).lean();
  assert.equal(line.text, 'Rishi removed day 2 from the itinerary');

  const undone = await call('POST', `/groups/${group._id}/itinerary/undo/${draft.draftId}`, rishi._id);
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  const restored = await ItineraryDay.find({ group: group._id }).sort({ dayNumber: 1 }).lean();
  assert.deepEqual(JSON.parse(JSON.stringify(restored)), JSON.parse(JSON.stringify(before)));
  assert.equal((await Group.findById(group._id).lean()).totalDays, 3);
});

withDb('a plan made before someone else changed the itinerary is not applied, and costs nothing', async () => {
  const { rishi, group } = await goaTrip({ days: 3 });
  understanding['Remove day 3'] = understood(dayPlanOf({ kind: 'remove_days', days: [3] }));
  const asked = await ask(rishi, group, 'Remove day 3');
  assert.equal(asked.status, 200);
  await ItineraryDay.updateOne({ group: group._id, dayNumber: 1 }, { $set: { title: 'Changed meanwhile' } });

  const applied = await call('POST', '/assistant/commit', rishi._id, { draftId: asked.data.drafts[0].draftId });
  assert.equal(applied.status, 409);
  assert.equal(applied.body.code, 'ITINERARY_OUT_OF_DATE');
  assert.equal(await ItineraryDay.countDocuments({ group: group._id }), 3);
  assert.equal(await ItineraryUndo.countDocuments({ group: group._id }), 0);
});

withDb('"plan my whole trip, 3 days": every day planned again and the trip set to 3 days', async () => {
  const { rishi, group } = await goaTrip();
  understanding['Plan my whole trip, 3 days, bachelor party'] = understood(dayPlanOf({ kind: 'plan_trip', count: 3, style: 'bachelor', wishes: 'bachelor party' }));
  const picks = ['aguada', 'candolim', 'britto'];
  planAnswers.push((facts) => ({
    reply: 'Here is a 3-day bachelor plan.',
    question: '',
    days: facts.targets.map((t, i) => ({
      dayNumber: t.dayNumber,
      title: `Day ${t.dayNumber} fun`,
      activities: [{ title: `Stop ${t.dayNumber}`, kind: 'sight', time: '11:00', durationMins: 90, pick: idOfName(facts, picks[i]), untilSunset: false, why: 'Worth it' }],
    })),
  }));

  const asked = await ask(rishi, group, 'Plan my whole trip, 3 days, bachelor party');
  assert.equal(asked.status, 202);
  const job = await waitForJob(rishi, asked.data.jobId);
  assert.equal(job.status, 'done', job.message);
  const draft = job.result.drafts[0];
  assert.equal(draft.scope, 'trip');
  assert.deepEqual(draft.trip, { days: 3, startDate: '2026-12-18', endDate: '2026-12-20' });
  assert.deepEqual(draft.days.map((d) => [d.dayNumber, d.status]), [[1, 'replaced'], [2, 'replaced'], [3, 'new']]);

  const applied = await call('POST', '/assistant/commit', rishi._id, { draftId: draft.draftId });
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  assert.equal(applied.data.created.creditsUsed, 20, 'a full plan costs one replan');
  assert.deepEqual((await ItineraryDay.find({ group: group._id }).sort({ dayNumber: 1 }).lean()).map((d) => d.title), ['Day 1 fun', 'Day 2 fun', 'Day 3 fun']);
  assert.equal((await Group.findById(group._id).lean()).totalDays, 3);
  const line = await Message.findOne({ group: group._id, type: 'system' }).sort({ createdAt: -1 }).lean();
  assert.equal(line.text, 'Rishi planned the whole trip again');
});

withDb('jobs: an unknown job is 404', async () => {
  const { rishi } = await goaTrip();
  const res = await call('GET', '/assistant/jobs/j_nothing_here', rishi._id);
  assert.equal(res.status, 404);
  assert.equal(res.body.code, 'JOB_NOT_FOUND');
});

withDb('a build older than Rishi\'s build 43 gets the plan directly, never a 202 it cannot read', async () => {
  const { rishi, group } = await goaTrip();
  understanding['Add one more day'] = understood(dayPlanOf({ kind: 'add_days', count: 1, style: 'friends' }));
  planAnswers.push((facts) => ({
    reply: 'Added day 3.',
    question: '',
    days: [{ dayNumber: 3, title: 'Easy day', activities: [{ title: 'Fort Aguada', kind: 'sight', time: '10:00', durationMins: 90, pick: idOfName(facts, 'aguada'), untilSunset: false, why: 'Old lighthouse' }] }],
  }));
  const res = await fetch(`${base}/api/v1/assistant/text`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${sign(rishi._id)}`, 'Content-Type': 'application/json', 'X-App-Platform': 'android', 'X-App-Build': '13' },
    body: JSON.stringify({ text: 'Add one more day', groupId: String(group._id), tz: 'Asia/Kolkata', focus: 'itinerary' }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.jobId, undefined);
  assert.equal(body.data.drafts[0].days[0].dayNumber, 3);
  assert.ok(body.data.drafts[0].changes.length >= 1, 'older builds read the changes');
});
