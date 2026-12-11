require('../testkit/safeEnv');

/**
 * Place search on Google Places (New): autocomplete under a session token,
 * Place Details for the picked place, and Geoapify when Google is not to be
 * used. Nothing here reaches Google or Geoapify: both are stand-ins.
 *
 * Needs MongoDB on 127.0.0.1:27017 for the database parts (skipped otherwise).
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
const PlaceCache = require('../src/models/PlaceCache');
const PlaceLookup = require('../src/models/PlaceLookup');
const PlaceLocation = require('../src/models/PlaceLocation');
const google = require('../src/services/googlePlaces.service');
const places = require('../src/services/places.service');
const testers = require('../src/integrations/testers');

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_google_places';
const KEY = 'AIzaTestOnlyKey0123456789abcdefghijklmno';
let db = false;
let server;
let base;

const sign = (userId) => jwt.sign({ sub: String(userId) }, env.jwtSecret, { expiresIn: '1h' });
const call = async (url, userId) => {
  const res = await fetch(base + url, { headers: { Authorization: `Bearer ${sign(userId)}` } });
  return { status: res.status, body: await res.json().catch(() => null) };
};

// ---- Stand-ins ----------------------------------------------------------------

const BURGER = {
  placePrediction: {
    placeId: 'ChIJBurgerFactoryGoa01',
    text: { text: 'Burger Factory, Candolim, Goa, India' },
    structuredFormat: { mainText: { text: 'Burger Factory' }, secondaryText: { text: 'Candolim, Goa, India' } },
    types: ['hamburger_restaurant', 'restaurant', 'food', 'point_of_interest', 'establishment'],
    distanceMeters: 12345,
  },
};
const TOWN = {
  placePrediction: {
    placeId: 'ChIJCandolimTown00001',
    structuredFormat: { mainText: { text: 'Candolim' }, secondaryText: { text: 'Goa, India' } },
    types: ['locality', 'political', 'geocode'],
  },
};
const GOA = { placeId: 'geo-goa', name: 'Goa', formatted: 'Goa, India', lat: 15.3, lon: 74.1, bbox: [73.6, 14.9, 74.3, 15.8] };

// Google as a list of answers; every request is kept for the test to read.
let calls;
let answers;
const jsonResponse = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const saved = {};
const stub = ({ googleKey = KEY } = {}) => {
  calls = [];
  answers = [];
  saved.fetch = google.outside.fetch;
  saved.geocode = places.geocodeDestination;
  saved.searchByName = places.searchByName;
  saved.key = env.googlePlaces.apiKey;
  saved.cap = env.googlePlaces.dailyCap;
  saved.userCap = env.geoapify.searchUserDailyCap;
  env.googlePlaces.apiKey = googleKey;
  google.outside.fetch = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
    const next = answers.shift();
    if (!next) throw new Error(`unexpected Google call: ${url}`);
    return jsonResponse(next.status ?? 200, next.body ?? {});
  };
  places.geocodeDestination = async () => GOA;
  places.searchByName = async () => [
    { placeId: 'osm-1', name: 'Some Cafe', category: 'Café', emoji: '☕', address: 'Goa', lat: 15, lon: 74, distanceKm: 3 },
  ];
  google.resetBreaker();
};
const unstub = () => {
  google.outside.fetch = saved.fetch;
  places.geocodeDestination = saved.geocode;
  places.searchByName = saved.searchByName;
  env.googlePlaces.apiKey = saved.key;
  env.googlePlaces.dailyCap = saved.cap;
  env.geoapify.searchUserDailyCap = saved.userCap;
  google.resetBreaker();
};

const quietErrors = async (run) => {
  const original = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args.join(' '));
  try {
    await run();
  } finally {
    console.error = original;
  }
  return logged;
};

let n = 0;
const tripFor = async (location = 'Goa') => {
  n += 1;
  const user = await User.create({ name: `Traveller ${n}`, email: `gp${n}@example.test`, password: 'Passw0rd!x', emailVerified: true });
  const other = await User.create({ name: `Friend ${n}`, email: `gpf${n}@example.test`, password: 'Passw0rd!x', emailVerified: true });
  const group = await Group.create({
    name: `Trip ${n}`,
    createdBy: user._id,
    admin: user._id,
    members: [user._id, other._id],
    location,
  });
  return { user, other, group };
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
    await Promise.all([PlaceLookup.syncIndexes(), PlaceLocation.syncIndexes(), PlaceCache.syncIndexes()]);
    db = true;
  } catch (err) {
    console.log(`googlePlaces database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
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

// ---- Pure parts ---------------------------------------------------------------

test('a Google suggestion becomes the row the app already draws', () => {
  const item = google.toItem(BURGER, { withDistance: true });
  assert.deepEqual(item, {
    placeId: 'ChIJBurgerFactoryGoa01',
    name: 'Burger Factory',
    category: 'Restaurant',
    categoryKey: 'restaurant',
    emoji: '🍽️',
    address: 'Candolim, Goa, India',
    lat: null,
    lon: null,
    distanceKm: 12.3,
    source: 'google',
  });
  assert.equal(google.toItem(BURGER).distanceKm, null);
  assert.equal(google.toItem({}), null);
  assert.equal(google.toItem({ placePrediction: { placeId: 'x', structuredFormat: { mainText: { text: ' ' } } } }), null);
});

test('hotels read as hotels, resorts as resorts, anything unknown as a place', () => {
  assert.equal(google.kindOf(['resort_hotel', 'hotel', 'lodging'])[1], 'Resort');
  assert.equal(google.kindOf(['lodging', 'point_of_interest'])[1], 'Stay');
  assert.equal(google.kindOf(['hindu_temple', 'place_of_worship'])[2], '🛕');
  assert.deepEqual(google.kindOf(['establishment']), ['place', 'Place', '📍']);
  assert.ok(google.isVisitable(BURGER.placePrediction.types));
  assert.ok(!google.isVisitable(TOWN.placePrediction.types));
});

test('the search leans towards the destination: its box, else a circle round its centre', () => {
  assert.deepEqual(google.biasOf(GOA), {
    rectangle: { low: { latitude: 14.9, longitude: 73.6 }, high: { latitude: 15.8, longitude: 74.3 } },
  });
  assert.deepEqual(google.biasOf({ lat: 15, lon: 74, bbox: null }), {
    circle: { center: { latitude: 15, longitude: 74 }, radius: 20000 },
  });
  assert.equal(google.biasOf(null), null);
});

test('one session token per person while they type; a new one after a pause or a pick', () => {
  const t0 = 1_000_000;
  const a = google.sessionFor('u1|g1', t0);
  assert.match(a, /^[0-9a-f-]{36}$/);
  assert.equal(google.sessionFor('u1|g1', t0 + 60_000), a);
  assert.equal(google.currentSession('u1|g1', t0 + 60_000), a);
  assert.notEqual(google.sessionFor('u2|g1', t0), a);
  // A long pause: a new session.
  const b = google.sessionFor('u1|g1', t0 + 60_000 + google.SESSION_IDLE_MS + 1);
  assert.notEqual(b, a);
  google.endSession('u1|g1');
  assert.equal(google.currentSession('u1|g1', t0 + 60_000 + google.SESSION_IDLE_MS + 2), undefined);
});

test('autocomplete asks Google the right way: key in a header, session, bias, hotels only for stays', async () => {
  stub();
  try {
    answers.push({ body: { suggestions: [BURGER, TOWN] } });
    const items = await google.autocomplete({ type: 'attraction', input: 'Burger Fac', resolved: GOA, regionCode: 'IN', sessionToken: 'tok-12345678' });
    assert.deepEqual(items.map((i) => i.name), ['Burger Factory']);
    const [{ url, init, body }] = calls;
    assert.equal(url, 'http://127.0.0.1:9/v1/places:autocomplete');
    assert.ok(!url.includes(KEY), 'the key never goes in the address');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers['X-Goog-Api-Key'], KEY);
    assert.equal(body.input, 'Burger Fac');
    assert.equal(body.sessionToken, 'tok-12345678');
    assert.deepEqual(body.includedRegionCodes, ['in']);
    assert.ok(body.locationBias.rectangle);
    assert.deepEqual(body.origin, { latitude: 15.3, longitude: 74.1 });
    assert.equal(body.includedPrimaryTypes, undefined);

    answers.push({ body: { suggestions: [] } });
    await google.autocomplete({ type: 'stay', input: 'Taj', resolved: { ...GOA, scope: 'state' } });
    assert.deepEqual(calls[1].body.includedPrimaryTypes, google.STAY_TYPES);
    // A state has no centre worth measuring from.
    assert.equal(calls[1].body.origin, undefined);
    assert.equal(calls[1].body.sessionToken, undefined);
  } finally {
    unstub();
  }
});

test('Place Details asks only for name, address, location and ID, under the session', async () => {
  stub();
  try {
    answers.push({
      body: { id: 'ChIJBurgerFactoryGoa01', displayName: { text: 'Burger Factory' }, formattedAddress: 'Candolim, Goa 403515, India', location: { latitude: 15.51, longitude: 73.77 } },
    });
    const place = await google.details('ChIJBurgerFactoryGoa01', 'tok-12345678');
    assert.deepEqual(place, { placeId: 'ChIJBurgerFactoryGoa01', name: 'Burger Factory', address: 'Candolim, Goa 403515, India', lat: 15.51, lon: 73.77 });
    const { url, init } = calls[0];
    assert.equal(init.method, 'GET');
    assert.equal(init.headers['X-Goog-FieldMask'], 'id,displayName,formattedAddress,location');
    assert.equal(new URL(url).pathname, '/v1/places/ChIJBurgerFactoryGoa01');
    assert.equal(new URL(url).searchParams.get('sessionToken'), 'tok-12345678');
  } finally {
    unstub();
  }
});

test('a refused key is logged with the IP Google names, and Google is left alone for a while', async () => {
  stub();
  try {
    const ipMessage = 'The provided API key has an IP address restriction. The originating IP address of the call (203.0.113.7) violates this restriction.';
    answers.push({ status: 403, body: { error: { code: 403, message: ipMessage, status: 'PERMISSION_DENIED' } } });
    const logged = await quietErrors(async () => {
      await assert.rejects(google.autocomplete({ type: 'attraction', input: 'Burger' }), (err) => err.kind === 'AUTH');
    });
    assert.ok(logged.some((line) => line.includes('203.0.113.7')), 'the calling IP is in the log');
    assert.ok(!logged.some((line) => line.includes(KEY)), 'the key is never logged');
    assert.equal(google.isBreakerOpen(), true);
  } finally {
    unstub();
  }
  assert.equal(google.isBreakerOpen(), false);
});

test('the admin panel Test button shows what Google said about the key', async () => {
  const original = testers.outside.fetch;
  try {
    testers.outside.fetch = async () =>
      jsonResponse(403, { error: { message: 'The originating IP address of the call (203.0.113.7) violates this restriction.' } });
    const refused = await testers.googlePlaces({ apiKey: KEY });
    assert.equal(refused.ok, false);
    assert.match(refused.message, /203\.0\.113\.7/);

    testers.outside.fetch = async () => jsonResponse(200, { suggestions: [] });
    assert.equal((await testers.googlePlaces({ apiKey: KEY })).ok, true);
    assert.equal((await testers.googlePlaces({ apiKey: '' })).ok, false);
  } finally {
    testers.outside.fetch = original;
  }
});

// ---- Through the API ----------------------------------------------------------

withDb('Burger Factory is found on Google, labelled Google Maps, and the answer is not stored', async () => {
  const { user, group } = await tripFor('Goa');
  answers.push({ body: { suggestions: [BURGER, TOWN] } });
  const res = await call(`/api/v1/groups/${group._id}/places/search?type=attraction&q=Burger%20Factory`, user._id);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const data = res.body.data;
  assert.equal(data.configured, true);
  assert.deepEqual(data.items.map((i) => i.name), ['Burger Factory']);
  assert.equal(data.provider.attribution, 'Google Maps');
  assert.equal(data.query, 'Burger Factory');
  // A server-kept session token, since this app sends none.
  assert.match(calls[0].body.sessionToken, /^[0-9a-f-]{36}$/);
  assert.equal(await PlaceCache.countDocuments({ key: /^search\|/ }), 0, "Google's answers are never cached");
  assert.equal(await PlaceLookup.countDocuments({ provider: 'google', type: 'search' }), 1);

  // The same words again ask Google again (nothing kept), in the same session.
  answers.push({ body: { suggestions: [BURGER] } });
  await call(`/api/v1/groups/${group._id}/places/search?type=attraction&q=Burger%20Factory`, user._id);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.sessionToken, calls[0].body.sessionToken);
});

withDb("the app's own session token is used when it sends one", async () => {
  const { user, group } = await tripFor('Goa');
  answers.push({ body: { suggestions: [BURGER] } });
  const token = '3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c';
  const res = await call(`/api/v1/groups/${group._id}/places/search?type=attraction&q=Burger&session=${token}`, user._id);
  assert.equal(res.status, 200);
  assert.equal(calls[0].body.sessionToken, token);
  const bad = await call(`/api/v1/groups/${group._id}/places/search?type=attraction&q=Burger&session=no%20spaces`, user._id);
  assert.equal(bad.status, 400);
});

withDb('when Google fails the search answers from Geoapify instead', async () => {
  const { user, group } = await tripFor('Goa');
  answers.push({ status: 500, body: { error: { message: 'backend error' } } });
  let res;
  await quietErrors(async () => {
    res = await call(`/api/v1/groups/${group._id}/places/search?type=attraction&q=Cafe`, user._id);
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.items.map((i) => i.name), ['Some Cafe']);
  assert.equal(res.body.data.provider.name, places.PROVIDER.name);
});

withDb('a refused key sends searches to Geoapify without asking Google again', async () => {
  const { user, group } = await tripFor('Goa');
  answers.push({ status: 403, body: { error: { message: 'API key not valid.' } } });
  await quietErrors(async () => {
    const first = await call(`/api/v1/groups/${group._id}/places/search?type=attraction&q=Cafe`, user._id);
    assert.equal(first.body.data.items[0].name, 'Some Cafe');
  });
  const second = await call(`/api/v1/groups/${group._id}/places/search?type=attraction&q=Cafe%20two`, user._id);
  assert.equal(second.body.data.items[0].name, 'Some Cafe');
  assert.equal(calls.length, 1, 'Google was asked once');
});

withDb("past Google's daily cap the search uses Geoapify, and Geoapify's own cap ignores Google's calls", async () => {
  const { user, group } = await tripFor('Goa');
  await PlaceLookup.deleteMany({});
  env.googlePlaces.dailyCap = 2;
  await PlaceLookup.create([
    { user: user._id, group: group._id, type: 'search', provider: 'google', key: 'a' },
    { user: user._id, group: group._id, type: 'search', provider: 'google', key: 'b' },
  ]);
  const res = await call(`/api/v1/groups/${group._id}/places/search?type=attraction&q=Cafe`, user._id);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.items[0].name, 'Some Cafe');
  assert.equal(calls.length, 0, 'Google was not asked');
});

withDb("a person's own daily search limit counts Google searches too", async () => {
  const { user, group } = await tripFor('Goa');
  env.geoapify.searchUserDailyCap = 1;
  answers.push({ body: { suggestions: [BURGER] } });
  assert.equal((await call(`/api/v1/groups/${group._id}/places/search?type=attraction&q=Burger`, user._id)).status, 200);
  const second = await call(`/api/v1/groups/${group._id}/places/search?type=attraction&q=Burger%20F`, user._id);
  assert.equal(second.status, 429);
  assert.equal(second.body.code, 'PLACES_SEARCH_LIMIT');
});

withDb('picking a place gets its details in the same session, keeps only its coordinates, and the next pick is free', async () => {
  const { user, other, group } = await tripFor('Goa');
  answers.push({ body: { suggestions: [BURGER] } });
  await call(`/api/v1/groups/${group._id}/places/search?type=attraction&q=Burger`, user._id);
  const searchToken = calls[0].body.sessionToken;

  answers.push({
    body: { id: 'ChIJBurgerFactoryGoa01', displayName: { text: 'Burger Factory' }, formattedAddress: 'Candolim, Goa 403515, India', location: { latitude: 15.51, longitude: 73.77 } },
  });
  const picked = await call(`/api/v1/groups/${group._id}/places/details/ChIJBurgerFactoryGoa01`, user._id);
  assert.equal(picked.status, 200, JSON.stringify(picked.body));
  assert.deepEqual(picked.body.data, {
    place: { placeId: 'ChIJBurgerFactoryGoa01', name: 'Burger Factory', address: 'Candolim, Goa 403515, India', lat: 15.51, lon: 73.77 },
    cached: false,
  });
  assert.equal(new URL(calls[1].url).searchParams.get('sessionToken'), searchToken);

  const kept = await PlaceLocation.findOne({ placeId: 'ChIJBurgerFactoryGoa01' }).lean();
  assert.deepEqual([kept.lat, kept.lon], [15.51, 73.77]);
  assert.equal(kept.name, undefined, 'no name or address is kept');
  const days = (new Date(kept.expiresAt) - Date.now()) / 86400000;
  assert.ok(days > 28.9 && days <= 29, `kept ${days} days`);

  // The session ended: the next search starts a new one.
  answers.push({ body: { suggestions: [] } });
  await call(`/api/v1/groups/${group._id}/places/search?type=attraction&q=Pizza`, user._id);
  assert.notEqual(calls[2].body.sessionToken, searchToken);

  // Someone else picking the same place: from the kept coordinates, no call.
  const again = await call(`/api/v1/groups/${group._id}/places/details/ChIJBurgerFactoryGoa01`, other._id);
  assert.equal(again.status, 200);
  assert.deepEqual(again.body.data, {
    place: { placeId: 'ChIJBurgerFactoryGoa01', name: null, address: null, lat: 15.51, lon: 73.77 },
    cached: true,
  });
  assert.equal(calls.length, 3);
});

withDb('details: a place Google does not know is 404, a non-member is refused, Google off is unavailable', async () => {
  const { user, group } = await tripFor('Goa');
  answers.push({ status: 404, body: { error: { message: 'Not found' } } });
  let missing;
  await quietErrors(async () => {
    missing = await call(`/api/v1/groups/${group._id}/places/details/ChIJNoSuchPlace00000`, user._id);
  });
  assert.equal(missing.status, 404);
  assert.equal(missing.body.code, 'PLACE_NOT_FOUND');

  const stranger = await User.create({ name: 'Stranger', email: `stranger${n}@example.test`, password: 'Passw0rd!x', emailVerified: true });
  const refused = await call(`/api/v1/groups/${group._id}/places/details/ChIJBurgerFactoryGoa99`, stranger._id);
  assert.ok([403, 404].includes(refused.status), String(refused.status));

  env.googlePlaces.apiKey = '';
  const off = await call(`/api/v1/groups/${group._id}/places/details/ChIJBurgerFactoryGoa99`, user._id);
  assert.equal(off.status, 503);
  assert.equal(calls.length, 1);
});

withDb('without a Google key everything runs on Geoapify exactly as before', async () => {
  env.googlePlaces.apiKey = '';
  const { user, group } = await tripFor('Goa');
  const res = await call(`/api/v1/groups/${group._id}/places/search?type=attraction&q=Cafe`, user._id);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.items[0].name, 'Some Cafe');
  assert.equal(res.body.data.provider.name, places.PROVIDER.name);
  assert.equal(calls.length, 0);
});
