const env = require('../config/env');
const integrations = require('../integrations/store');

/**
 * Driving time between two stops of a day (smart planner brief, 12 Dec:
 * "real travel time via Google Distance Matrix (driving), rounded up to 5
 * minutes"). Google's Distance Matrix is a legacy API that new keys cannot
 * turn on; its successor is the Routes API's Compute Route Matrix, asked here
 * for one origin and one destination at a time, which Google bills as one
 * element (the cheapest way to get each leg of a day).
 *
 * Uses the same Google key as Places (admin panel, Google Places card). The
 * key needs "Routes API" enabled in Google Cloud. When Google cannot be asked
 * (no key, Routes API not enabled, a timeout), the time is estimated from the
 * straight-line distance instead, so a plan never fails for want of it.
 * Results are kept in memory for an hour only.
 */

const ROUTES_URL = 'https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix';
const TIMEOUT_MS = 4000;
const MEMO_MS = 60 * 60 * 1000;
const MEMO_MAX = 5000;
const BREAKER_MS = 10 * 60 * 1000;
const STEP = 5;

const refuseInTests = () => {
  throw new Error('No outside calls in tests: mock travel.service outside.fetch');
};

// Every call that leaves the server goes through here, so tests replace it.
const outside = { fetch: env.nodeEnv === 'test' ? refuseInTests : (url, init) => fetch(url, init) };

let breakerOpenUntil = 0;
const memo = new Map();

const roundUp = (minutes) => Math.max(STEP, Math.ceil(minutes / STEP) * STEP);

// Kilometres between two points (haversine).
const kmBetween = (a, b) => {
  const r = (d) => (d * Math.PI) / 180;
  const dLat = r(b.lat - a.lat);
  const dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
};

const isPoint = (p) => p && typeof p.lat === 'number' && typeof p.lng === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lng);

/**
 * A guess from the map: roads are about a third longer than the straight
 * line; town driving about 22 km/h, longer drives about 40 km/h; plus 5
 * minutes to park and walk in. Pure.
 */
const estimateMinutes = (a, b) => {
  const km = kmBetween(a, b) * 1.35;
  if (km < 0.4) return STEP;
  const speed = km < 12 ? 22 : 40;
  return roundUp((km / speed) * 60 + 5);
};

const keyOf = (a, b) => `${a.lat.toFixed(4)},${a.lng.toFixed(4)}>${b.lat.toFixed(4)},${b.lng.toFixed(4)}`;

const point = (p) => ({ waypoint: { location: { latLng: { latitude: p.lat, longitude: p.lng } } } });

// "1234s" -> 1234
const secondsOf = (value) => {
  const match = /^(\d+(?:\.\d+)?)s$/.exec(String(value ?? ''));
  return match ? Number(match[1]) : null;
};

const askGoogle = async (a, b, apiKey) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await outside.fetch(ROUTES_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'originIndex,destinationIndex,duration,status,condition',
      },
      body: JSON.stringify({ origins: [point(a)], destinations: [point(b)], travelMode: 'DRIVE', routingPreference: 'TRAFFIC_UNAWARE' }),
      signal: controller.signal,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      const message = String(json?.error?.message ?? (Array.isArray(json) ? json[0]?.error?.message : '') ?? '').slice(0, 200);
      console.error(`[travel] Google Routes answered ${res.status}: ${message}`);
      if (res.status === 401 || res.status === 403) {
        breakerOpenUntil = Date.now() + BREAKER_MS;
        console.error('[travel] the Google key cannot use the Routes API (enable "Routes API" for it in Google Cloud); estimating from the map for now');
      }
      return null;
    }
    const element = (Array.isArray(json) ? json : [json]).find((row) => row && (row.originIndex ?? 0) === 0);
    if (!element || (element.condition && element.condition !== 'ROUTE_EXISTS')) return null;
    const seconds = secondsOf(element.duration);
    return seconds === null ? null : roundUp(seconds / 60);
  } catch (err) {
    if (!controller.signal.aborted) console.error('[travel] Google Routes could not be reached:', err.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Driving minutes for each leg, in the order given: `legs` is a list of
 * [from, to] points ({ lat, lng }). Asked of Google in parallel; a leg Google
 * cannot answer is estimated. A leg without two points is null. Resolves to
 * [{ minutes, source: 'google' | 'estimate' } | null].
 */
const legMinutes = async (legs) => {
  const { apiKey } = integrations.googlePlaces();
  const useGoogle = Boolean(apiKey) && Date.now() >= breakerOpenUntil;
  return Promise.all(
    (legs ?? []).map(async ([a, b]) => {
      if (!isPoint(a) || !isPoint(b)) return null;
      if (kmBetween(a, b) < 0.15) return { minutes: 0, source: 'estimate' };
      const key = keyOf(a, b);
      const known = memo.get(key);
      if (known && known.until > Date.now()) return { minutes: known.minutes, source: 'google' };
      const minutes = useGoogle ? await askGoogle(a, b, apiKey) : null;
      if (minutes === null) return { minutes: estimateMinutes(a, b), source: 'estimate' };
      if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value);
      memo.set(key, { minutes, until: Date.now() + MEMO_MS });
      return { minutes, source: 'google' };
    })
  );
};

const resetForTests = () => {
  memo.clear();
  breakerOpenUntil = 0;
};

module.exports = { outside, legMinutes, estimateMinutes, kmBetween, roundUp, resetForTests, ROUTES_URL };
