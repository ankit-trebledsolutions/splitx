const crypto = require('crypto');
const integrations = require('../integrations/store');

/**
 * The one file that talks to Google Places (the "New" API). Used only for the
 * name search on the Stays and Attractions tabs and for a picked place's
 * details; the "Suggested in ..." cards stay on Geoapify (places.service).
 *
 * How it is used, as Google prices it:
 *  - Autocomplete while someone types, all under one session token, then
 *  - Place Details for the one place they pick, with the same token, which
 *    ends the session.
 * The app may send its own token; when it does not, the server keeps one per
 * person and group, reused while they keep typing (sessionFor).
 *
 * Google's terms allow keeping only place IDs (for ever) and coordinates (up
 * to 30 days). So search answers are never stored: placeSuggestion.service
 * keeps only a picked place's coordinates, for 29 days.
 *
 * Callers get items or a GooglePlacesError whose `kind` says what went wrong;
 * Google's own error text is logged here (it names the calling IP address
 * when the key's IP restriction refuses us) and goes no further.
 */

class GooglePlacesError extends Error {
  constructor(kind, { message, status } = {}) {
    super(message || kind);
    this.name = 'GooglePlacesError';
    this.kind = kind; // AUTH | RATE_LIMIT | SERVER | NETWORK | TIMEOUT | NOT_FOUND | BAD_RESPONSE
    this.status = status;
  }
}

const PROVIDER = { name: 'Google', attribution: 'Google Maps', url: 'https://www.google.com/maps' };

const isConfigured = () => Boolean(integrations.googlePlaces().apiKey);

// A refused key fails every request the same way: while the breaker is open,
// searches go straight to Geoapify instead of each one trying Google first.
const BREAKER_MS = 10 * 60 * 1000;
let breakerOpenUntil = 0;
const isBreakerOpen = () => Date.now() < breakerOpenUntil;
const resetBreaker = () => {
  breakerOpenUntil = 0;
};
integrations.onChange((key) => {
  if (key === 'googlePlaces') resetBreaker();
});

// Tests must never reach Google, even with a real key in the environment.
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);
const assertLocalInTests = (baseUrl) => {
  if (process.env.NODE_ENV !== 'test') return;
  if (!LOCAL_HOSTS.has(new URL(baseUrl).hostname)) {
    throw new Error(`Refusing to call ${baseUrl} while NODE_ENV is test`);
  }
};

// Every call that leaves the server goes through here, so tests can replace it.
const outside = { fetch: (url, init) => fetch(url, init) };

// ---- Session tokens -----------------------------------------------------------

// Typing pauses for longer than this start a new session.
const SESSION_IDLE_MS = 3 * 60 * 1000;
const MAX_SESSIONS = 20000;
const sessions = new Map(); // key -> { token, usedAt }, oldest use first

const fresh = (entry, now) => entry && now - entry.usedAt <= SESSION_IDLE_MS;

// The token for this person's current search (a new one after a pause).
const sessionFor = (key, now = Date.now()) => {
  let entry = sessions.get(key);
  if (!fresh(entry, now)) entry = { token: crypto.randomUUID() };
  entry.usedAt = now;
  sessions.delete(key);
  sessions.set(key, entry);
  while (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
  return entry.token;
};

// The token of a search still going on, or undefined: for Place Details.
const currentSession = (key, now = Date.now()) => {
  const entry = sessions.get(key);
  return fresh(entry, now) ? entry.token : undefined;
};

// A place was picked: the next search starts a new session.
const endSession = (key) => {
  sessions.delete(key);
};

// ---- What the app sees ----------------------------------------------------------

// First match wins: [Google type, label, emoji].
const KINDS = [
  ['resort_hotel', 'Resort', '🏝️'],
  ['hotel', 'Hotel', '🏨'],
  ['hostel', 'Hostel', '🛏️'],
  ['guest_house', 'Guest house', '🏡'],
  ['bed_and_breakfast', 'B&B', '🏡'],
  ['lodging', 'Stay', '🏨'],
  ['hindu_temple', 'Temple', '🛕'],
  ['church', 'Church', '⛪'],
  ['mosque', 'Mosque', '🕌'],
  ['synagogue', 'Synagogue', '🕍'],
  ['place_of_worship', 'Place of worship', '🛐'],
  ['museum', 'Museum', '🏛️'],
  ['art_gallery', 'Art gallery', '🖼️'],
  ['historical_landmark', 'Landmark', '🏰'],
  ['monument', 'Monument', '🗿'],
  ['beach', 'Beach', '🏖️'],
  ['national_park', 'National park', '🏞️'],
  ['park', 'Park', '🌳'],
  ['zoo', 'Zoo', '🦁'],
  ['aquarium', 'Aquarium', '🐠'],
  ['amusement_park', 'Amusement park', '🎢'],
  ['natural_feature', 'Nature', '🏞️'],
  ['tourist_attraction', 'Attraction', '📍'],
  ['restaurant', 'Restaurant', '🍽️'],
  ['cafe', 'Café', '☕'],
  ['coffee_shop', 'Café', '☕'],
  ['bakery', 'Bakery', '🥐'],
  ['bar', 'Bar', '🍸'],
  ['night_club', 'Night club', '🪩'],
  ['meal_takeaway', 'Takeaway', '🥡'],
  ['food', 'Food', '🍽️'],
  ['shopping_mall', 'Mall', '🛍️'],
  ['market', 'Market', '🛒'],
  ['store', 'Shop', '🛍️'],
  ['airport', 'Airport', '✈️'],
  ['train_station', 'Station', '🚉'],
  ['bus_station', 'Bus station', '🚌'],
];
const DEFAULT_KIND = ['place', 'Place', '📍'];

const kindOf = (types = []) => {
  const have = new Set(types);
  return KINDS.find(([type]) => have.has(type)) ?? DEFAULT_KIND;
};

// Hotels by their primary type (Google allows five here).
const STAY_TYPES = ['hotel', 'resort_hotel', 'lodging', 'guest_house', 'hostel'];

// A town, a district or a road is not something to visit; a café, a beach or a fort is.
const VISITABLE = new Set(['establishment', 'point_of_interest', 'natural_feature', 'tourist_attraction', 'park']);
const isVisitable = (types = []) => types.some((type) => VISITABLE.has(type));

const round1 = (value) => Math.round(value * 10) / 10;

// One autocomplete suggestion as the app sees it (the same shape as Geoapify's
// items). No coordinates: those come from Place Details, when it is picked.
const toItem = (suggestion, { withDistance = false } = {}) => {
  const p = suggestion?.placePrediction;
  if (!p?.placeId) return null;
  const name = String(p.structuredFormat?.mainText?.text || p.text?.text || '').trim();
  if (!name) return null;
  const types = Array.isArray(p.types) ? p.types : [];
  const [categoryKey, category, emoji] = kindOf(types);
  return {
    placeId: String(p.placeId),
    name: name.slice(0, 120),
    category,
    categoryKey,
    emoji,
    address: String(p.structuredFormat?.secondaryText?.text || '').trim().slice(0, 200),
    lat: null,
    lon: null,
    distanceKm: withDistance && typeof p.distanceMeters === 'number' ? round1(p.distanceMeters / 1000) : null,
    source: 'google',
  };
};

// Where to look first: the destination's box when the geocoder gave one,
// else a circle round its centre. A bias, not a fence: a famous place just
// outside still shows.
const CITY_RADIUS_M = 20000;
const biasOf = (resolved) => {
  if (!resolved || typeof resolved.lat !== 'number' || typeof resolved.lon !== 'number') return null;
  const b = resolved.bbox;
  if (Array.isArray(b) && b.length === 4 && b.every((v) => typeof v === 'number') && (b[0] !== b[2] || b[1] !== b[3])) {
    const [lon1, lat1, lon2, lat2] = b;
    return {
      rectangle: {
        low: { latitude: Math.min(lat1, lat2), longitude: Math.min(lon1, lon2) },
        high: { latitude: Math.max(lat1, lat2), longitude: Math.max(lon1, lon2) },
      },
    };
  }
  return { circle: { center: { latitude: resolved.lat, longitude: resolved.lon }, radius: CITY_RADIUS_M } };
};

// ---- HTTP ------------------------------------------------------------------------

const request = async (method, path, { body, query, fieldMask } = {}) => {
  const { apiKey, baseUrl, timeoutMs } = integrations.googlePlaces();
  assertLocalInTests(baseUrl);
  const url = new URL(path, baseUrl);
  if (query) url.search = new URLSearchParams(query);

  const headers = { 'X-Goog-Api-Key': apiKey };
  if (fieldMask) headers['X-Goog-FieldMask'] = fieldMask;
  if (body) headers['Content-Type'] = 'application/json';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await outside.fetch(url.toString(), {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (controller.signal.aborted) throw new GooglePlacesError('TIMEOUT');
    console.error('[places] could not reach Google:', err.message);
    throw new GooglePlacesError('NETWORK');
  }

  let json;
  try {
    json = await res.json();
  } catch {
    json = null;
  } finally {
    clearTimeout(timer);
  }

  if (res.ok) return json ?? {};

  // Google's message never contains the key; for an IP restriction it names
  // the address the call came from, which is what has to be added to the key.
  const message = String(json?.error?.message || '').slice(0, 300);
  console.error(`[places] Google answered ${res.status} for ${path}: ${message}`);
  if (res.status === 401 || res.status === 403) {
    breakerOpenUntil = Date.now() + BREAKER_MS;
    console.error(
      `[places] Google refused the key: name searches use Geoapify for ${BREAKER_MS / 60000} minutes. ` +
        'If the message above names an IP address, add it to the key in Google Cloud.'
    );
    throw new GooglePlacesError('AUTH', { status: res.status, message });
  }
  if (res.status === 429) throw new GooglePlacesError('RATE_LIMIT', { status: res.status });
  if (res.status === 404) throw new GooglePlacesError('NOT_FOUND', { status: res.status });
  if (res.status >= 500) throw new GooglePlacesError('SERVER', { status: res.status });
  throw new GooglePlacesError('BAD_RESPONSE', { status: res.status, message });
};

/**
 * Places whose name starts like `input`, near the destination. Up to five, in
 * Google's order. `resolved` is the destination as the geocoder placed it
 * (null when unknown: then the caller puts the destination in `input`).
 */
const autocomplete = async ({ type, input, resolved = null, regionCode, sessionToken }) => {
  const body = { input, languageCode: 'en', includeQueryPredictions: false };
  if (sessionToken) body.sessionToken = sessionToken;
  const bias = biasOf(resolved);
  if (bias) body.locationBias = bias;
  // Distances only from a city's centre: a state or a country has none worth giving.
  const withDistance = Boolean(bias && !resolved.scope);
  if (withDistance) body.origin = { latitude: resolved.lat, longitude: resolved.lon };
  if (regionCode && /^[A-Za-z]{2}$/.test(regionCode)) body.includedRegionCodes = [regionCode.toLowerCase()];
  if (type === 'stay') body.includedPrimaryTypes = STAY_TYPES;

  const json = await request('POST', '/v1/places:autocomplete', { body });
  const suggestions = Array.isArray(json.suggestions) ? json.suggestions : [];
  return suggestions
    .filter((s) => type === 'stay' || isVisitable(s?.placePrediction?.types))
    .map((s) => toItem(s, { withDistance }))
    .filter(Boolean);
};

// Only what was asked for: name, address, location and place ID.
const DETAILS_FIELDS = 'id,displayName,formattedAddress,location';

/** One picked place: { placeId, name, address, lat, lon }. Ends the session it is given. */
const details = async (placeId, sessionToken) => {
  const query = { languageCode: 'en' };
  if (sessionToken) query.sessionToken = sessionToken;
  const json = await request('GET', `/v1/places/${encodeURIComponent(placeId)}`, { query, fieldMask: DETAILS_FIELDS });
  const lat = json.location?.latitude;
  const lon = json.location?.longitude;
  return {
    placeId: String(json.id || placeId),
    name: String(json.displayName?.text || '').trim().slice(0, 120) || null,
    address: String(json.formattedAddress || '').trim().slice(0, 200) || null,
    lat: typeof lat === 'number' ? lat : null,
    lon: typeof lon === 'number' ? lon : null,
  };
};

/**
 * Text Search (New): places matching `query` ("Burger Factory Cafe Panaji",
 * "nightclub in Goa"), leaning towards the destination. Tell Daizo uses it to
 * find a real place with its position in one call. `withRating` adds the
 * rating and number of reviews (a dearer Google SKU), for ranking venues.
 * `withDetails` adds whether it is open for business, its opening hours and
 * its clock's offset from UTC (the smart planner's checks). Resolves to
 * [{ placeId, name, address, lat, lng, rating, ratings, types, status, hours,
 * offset }].
 */
const textSearch = async ({ query, resolved, max = 5, withRating = false, withDetails = false }) => {
  const body = { textQuery: String(query).slice(0, 200), languageCode: 'en', pageSize: Math.min(Math.max(max, 1), 20) };
  const bias = biasOf(resolved);
  if (bias) body.locationBias = bias;
  const fields = ['places.id', 'places.displayName', 'places.formattedAddress', 'places.location', 'places.types'];
  if (withRating || withDetails) fields.push('places.rating', 'places.userRatingCount');
  if (withDetails) fields.push('places.businessStatus', 'places.regularOpeningHours', 'places.utcOffsetMinutes');
  const json = await request('POST', '/v1/places:searchText', { body, fieldMask: fields.join(',') });
  return (Array.isArray(json?.places) ? json.places : [])
    .map((place) => ({
      placeId: typeof place?.id === 'string' ? place.id : '',
      name: String(place?.displayName?.text ?? '').trim(),
      address: String(place?.formattedAddress ?? '').trim(),
      lat: typeof place?.location?.latitude === 'number' ? place.location.latitude : null,
      lng: typeof place?.location?.longitude === 'number' ? place.location.longitude : null,
      rating: typeof place?.rating === 'number' ? place.rating : null,
      ratings: Number.isInteger(place?.userRatingCount) ? place.userRatingCount : 0,
      types: Array.isArray(place?.types) ? place.types : [],
      ...(withDetails ? detailsOf(place) : {}),
    }))
    .filter((place) => place.placeId && place.name);
};

// Open for business, opening hours (Google's periods) and offset from UTC.
const detailsOf = (place) => ({
  status: typeof place?.businessStatus === 'string' ? place.businessStatus : null,
  hours: Array.isArray(place?.regularOpeningHours?.periods) ? place.regularOpeningHours.periods : null,
  offset: Number.isInteger(place?.utcOffsetMinutes) ? place.utcOffsetMinutes : null,
});

/**
 * Whether a known place is open for business, its opening hours and its
 * offset from UTC, by its place ID (the planner's places are found once a
 * week, their hours asked for each plan). Resolves to { status, hours, offset }.
 */
const hoursOf = async (placeId) => {
  const json = await request('GET', `/v1/places/${encodeURIComponent(placeId)}`, {
    query: { languageCode: 'en' },
    fieldMask: 'id,businessStatus,regularOpeningHours,utcOffsetMinutes',
  });
  return detailsOf(json);
};

module.exports = {
  GooglePlacesError,
  PROVIDER,
  isConfigured,
  isBreakerOpen,
  resetBreaker,
  autocomplete,
  details,
  textSearch,
  hoursOf,
  sessionFor,
  currentSession,
  endSession,
  outside,
  // For tests.
  toItem,
  kindOf,
  biasOf,
  isVisitable,
  STAY_TYPES,
  SESSION_IDLE_MS,
};
