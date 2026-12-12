const env = require('../config/env');
const integrations = require('../integrations/store');
const WebSearchCache = require('../models/WebSearchCache');
const AiError = require('../utils/AiError');
const { instantOf, wallClock } = require('../utils/taskRules');
const { sunsetMinutes } = require('../utils/sunset');
const ai = require('./ai.service');
const placeSuggestion = require('./placeSuggestion.service');
const tripEvents = require('./tripEvents.service');
const travel = require('./travel.service');
const rules = require('./itineraryRules');
const { STYLES, CATEGORIES, researchRequest, planRequest } = require('./itineraryPlanner.prompt');
const aiItineraryPrompt = require('./aiItinerary.prompt');
const { sanitizeItinerary } = require('./aiItinerary.sanitizer');

/**
 * The smart itinerary planner (Rishi's brief, 12 Dec): plans whole days of a
 * trip, for Tell Daizo ("add a day 3", "change day 1 completely", "plan my
 * whole trip, 4 days, bachelor party") and for Plan with AI.
 *
 *   1. Research (section 2b): two web searches in parallel (sights, then
 *      food and nightlife), over at least 5 sites, merged into one list of
 *      candidates ranked by how many sites recommend each; every candidate
 *      checked on Google Maps (exists, open for business, rating, reviews,
 *      hours, area, position). Under 4.0 stars is dropped. Kept 7 days per
 *      city and style (only the web's findings, Google's place ID and
 *      position: nothing else of Google's). Events on the trip dates come
 *      from tripEvents (kept 6 hours).
 *   2. The model plans the days, picking only candidates, the places the
 *      member named, events or the trip's own activities.
 *   3. Code checks every day (itineraryRules): overlaps with real drive
 *      times, one area a day, sensible times, sunset, opening hours, six
 *      stops at most, named places in, no repeats. Anything that fails goes
 *      back to the model once with the list of problems; what still fails
 *      after that is fixed in code (times moved, stops dropped).
 *
 * Nothing here saves anything: the callers turn the days into a draft
 * (itineraryVoice) or a saved plan (aiItinerary).
 */

const PLAN_TIMEOUT_MS = 70 * 1000;
const RESEARCH_TIMEOUT_MS = 60 * 1000;
// A plan waits this long for a city's first research; the research goes on
// and is kept for the next plan.
const RESEARCH_WAIT_MS = 30 * 1000;
const CANDIDATE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_MODEL = 'gpt-6.1-terra';
const MAX_CHECKED = 24;
const MAX_CANDIDATES_SHOWN = 30;
const MAX_NAMED = 8;
const MAX_EVENTS_SHOWN = 8;
const MAX_VISITED = 40;
const MAX_HOURS_LOOKUPS = 30;
const MAX_TARGETS = 14;
const MIN_RATING = 4.0;
const FAMOUS_RATING = 4.3;
const FAMOUS_REVIEWS = 500;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_ZONE = 'Asia/Kolkata';

const DEFAULT_MINUTES = {
  breakfast: 60,
  lunch: 75,
  dinner: 90,
  cafe: 60,
  beach: 150,
  sunset: 60,
  sight: 90,
  activity: 120,
  adventure: 120,
  shopping: 90,
  nightlife: 150,
  club: 180,
  casino: 150,
  event: 150,
  spa: 90,
  rest: 60,
  checkin: 30,
  travel: 60,
  other: 60,
};

const ICON_BY_KIND = {
  breakfast: 'cafe-outline',
  lunch: 'restaurant-outline',
  dinner: 'restaurant-outline',
  cafe: 'cafe-outline',
  beach: 'water-outline',
  sunset: 'sunny-outline',
  sight: 'camera-outline',
  activity: 'compass-outline',
  adventure: 'fitness-outline',
  shopping: 'bag-handle-outline',
  nightlife: 'wine-outline',
  club: 'musical-notes-outline',
  casino: 'sparkles-outline',
  event: 'ticket-outline',
  spa: 'leaf-outline',
  rest: 'bed-outline',
  checkin: 'bed-outline',
  travel: 'car-outline',
  other: 'location-outline',
};

const refuseInTests = () => {
  throw new Error('No outside calls in tests: mock itineraryPlanner.service outside.respond');
};

// Every OpenAI call goes through here, so tests replace it.
const outside = {
  respond: env.nodeEnv === 'test' ? refuseInTests : (body, timeoutMs) => ai.respondOnce(body, { timeoutMs }),
};

// ---- Small helpers --------------------------------------------------------------------

const pad = (n) => String(n).padStart(2, '0');
const hhmmOf = (minutes) => `${pad(Math.floor((((minutes % 1440) + 1440) % 1440) / 60))}:${pad(minutes % 60)}`;
const minutesOf = (hhmm) => {
  const match = /^(\d{2}):(\d{2})$/.exec(String(hhmm ?? ''));
  if (!match) return null;
  const [h, m] = [Number(match[1]), Number(match[2])];
  return h <= 23 && m <= 59 ? h * 60 + m : null;
};
const to12 = (minutes) => {
  if (minutes === null || minutes === undefined) return '';
  const m = ((minutes % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  return `${((h + 11) % 12) + 1}:${pad(m % 60)} ${h >= 12 ? 'PM' : 'AM'}`;
};
const clip = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const norm = (value) =>
  String(value ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const weekdayOf = (iso) => (iso ? new Date(`${iso}T12:00:00Z`).getUTCDay() : null);
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const hasPoint = (p) => p && typeof p.lat === 'number' && typeof p.lng === 'number';

const hostOf = (value) => {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return null;
  }
};

// "Shop 4, Calangute Road, Candolim, Goa 403515, India" -> "Candolim, Goa"
const shortAddress = (address) => {
  const parts = String(address ?? '')
    .split(',')
    .map((part) => part.replace(/\b\d{5,6}\b/g, '').trim())
    .filter(Boolean);
  if (parts.length > 1 && /^(india|indonesia|thailand|uae|united arab emirates|sri lanka|nepal|bhutan|maldives|vietnam|singapore|malaysia)$/i.test(parts.at(-1))) parts.pop();
  return parts.slice(-2).join(', ');
};

/** Minutes the clocks of `zone` are ahead of UTC on `isoDate`. */
const zoneOffset = (isoDate, zone = DEFAULT_ZONE) => {
  try {
    const at = instantOf(Date.parse(`${isoDate ?? new Date().toISOString().slice(0, 10)}T12:00:00Z`), zone);
    return Math.round((wallClock(at, zone) - at.getTime()) / 60000);
  } catch {
    return 330;
  }
};

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
};

const addUsage = (a, b) => {
  if (!b) return a;
  if (!a) return { ...b };
  const out = { ...a };
  for (const [key, value] of Object.entries(b)) if (typeof value === 'number') out[key] = (out[key] ?? 0) + value;
  return out;
};

const modelOf = () => integrations.openai().assistantModel || DEFAULT_MODEL;

// ---- Research -------------------------------------------------------------------------

const keyOf = (city, style) => `places|${norm(city)}|${style}`;

/**
 * Pure: the research answers merged into one list. A place counts once per
 * website that recommends it, and only websites the search really read count
 * (a link the model made up proves nothing). Most recommended first.
 * `answers`: [{ data, sources }].
 */
const mergeResearch = (answers) => {
  const byName = new Map();
  let order = 0;
  for (const answer of answers) {
    const read = new Set((answer?.sources ?? []).map(hostOf).filter(Boolean));
    for (const raw of Array.isArray(answer?.data?.places) ? answer.data.places : []) {
      const name = clip(raw?.name, 60);
      const key = norm(name);
      if (!key) continue;
      const hosts = (Array.isArray(raw?.urls) ? raw.urls : [])
        .map(hostOf)
        .filter((host) => host && (read.size === 0 || read.has(host)));
      const entry = byName.get(key) ?? {
        name,
        area: clip(raw?.area, 40),
        category: CATEGORIES.includes(raw?.category) ? raw.category : 'other',
        famousFor: clip(raw?.famousFor, 80),
        hosts: new Set(),
        order: (order += 1),
      };
      hosts.forEach((host) => entry.hosts.add(host));
      byName.set(key, entry);
    }
  }
  return [...byName.values()]
    .filter((entry) => entry.hosts.size > 0)
    .map(({ hosts, ...entry }) => ({ ...entry, mentions: hosts.size, hosts: [...hosts].slice(0, 6) }))
    .sort((a, b) => b.mentions - a.mentions || a.order - b.order);
};

const isFamous = (category, place) =>
  (category === 'food' || category === 'nightlife') &&
  typeof place?.rating === 'number' &&
  place.rating >= FAMOUS_RATING &&
  (place.ratings ?? 0) >= FAMOUS_REVIEWS;

/**
 * The checked candidates for a city and trip style. Resolves to { candidates,
 * cached, sites }; candidates: [{ name, area, category, famousFor, mentions,
 * famous, placeId, lat, lng, live }], where `live` (rating, hours, offset)
 * is there only when they were checked on Google just now.
 */
const research = async ({ group, userId, city, style, countryCode = '' }) => {
  const key = keyOf(city, style);
  const hit = await WebSearchCache.findOne({ key, expiresAt: { $gt: new Date() } }).lean();
  if (hit) return { candidates: hit.results, cached: true, sites: null };
  if (!integrations.openai().apiKey || ai.isBreakerOpen()) return { candidates: [], cached: false, sites: 0 };

  const model = modelOf();
  const settled = await Promise.allSettled(
    ['sights', 'food'].map((focus) => outside.respond(researchRequest({ model, city, style, focus, countryCode }), RESEARCH_TIMEOUT_MS))
  );
  const answers = settled.filter((s) => s.status === 'fulfilled').map((s) => s.value);
  for (const failed of settled.filter((s) => s.status === 'rejected')) {
    console.error('[planner] research search failed:', failed.reason?.kind ?? failed.reason?.message);
  }
  const merged = mergeResearch(answers);
  const sites = new Set(merged.flatMap((entry) => entry.hosts)).size;

  // Every candidate checked on Google Maps, in parallel.
  const top = merged.slice(0, MAX_CHECKED);
  const looked = await Promise.all(
    top.map((entry) =>
      placeSuggestion
        .findPlaces({ group, userId, query: [entry.name, entry.area, city].filter(Boolean).join(', '), max: 1, withDetails: true })
        .catch(() => ({ places: [] }))
    )
  );
  const seen = new Set();
  const candidates = [];
  top.forEach((entry, i) => {
    const place = looked[i].places[0];
    if (!place || !hasPoint(place) || seen.has(place.placeId)) return;
    if (place.status && place.status !== 'OPERATIONAL') return;
    if (typeof place.rating === 'number' && place.rating < MIN_RATING) return;
    seen.add(place.placeId);
    candidates.push({
      name: entry.name,
      area: entry.area || shortAddress(place.address),
      category: entry.category,
      famousFor: entry.famousFor,
      mentions: entry.mentions,
      famous: isFamous(entry.category, place),
      placeId: place.placeId,
      lat: place.lat,
      lng: place.lng,
      live: { rating: place.rating, ratings: place.ratings, hours: place.hours, offset: place.offset },
    });
  });
  console.log(`[planner] research ${city} / ${style}: ${merged.length} places from ${sites} sites, ${candidates.length} checked on Google`);

  // Kept a week: what the web said, and Google's place ID and position only.
  if (candidates.length) {
    await WebSearchCache.updateOne(
      { key },
      { $set: { results: candidates.map(({ live, ...kept }) => kept), expiresAt: new Date(Date.now() + CANDIDATE_TTL_MS) } },
      { upsert: true }
    ).catch((err) => console.error('[planner] research not cached:', err.message));
  }
  return { candidates, cached: false, sites };
};

// ---- The facts the model plans from --------------------------------------------------

const toMinutes = (saved) => {
  const match = /^\s*(\d{1,2}):(\d{2})\s*([AaPp][Mm])?\s*$/.exec(String(saved ?? ''));
  if (!match) return null;
  let h = Number(match[1]);
  const m = Number(match[2]);
  if (match[3]) {
    const pm = /p/i.test(match[3]);
    if (h === 12) h = pm ? 12 : 0;
    else if (pm) h += 12;
  }
  return h <= 23 && m <= 59 ? h * 60 + m : null;
};

/**
 * The trip's days as the model sees them, with refs: Map ref -> { day,
 * activity }. `days` are lean ItineraryDay rows with `isoDate`.
 */
const itineraryFacts = (days) => {
  const refs = new Map();
  let count = 0;
  const shown = days.slice(0, 30).map((day) => ({
    day: day.dayNumber,
    date: day.isoDate ?? null,
    title: clip(day.title, 80),
    activities: (day.activities ?? []).slice(0, 20).map((activity) => {
      count += 1;
      const ref = `a${count}`;
      refs.set(ref, { day, activity });
      const start = toMinutes(activity.time);
      const end = toMinutes(activity.endTime);
      return {
        ref,
        time: start === null ? '' : hhmmOf(start),
        end: end === null ? '' : hhmmOf(end),
        title: clip(activity.title, 80),
        location: clip(activity.location, 60),
        done: activity.done === true,
      };
    }),
  }));
  return { shown, refs };
};

// ---- Reading the model's answer ------------------------------------------------------

/**
 * Pure: the model's days for the targets, each activity tied to its place.
 * `lookup` holds candidates (c1..), named places (n1..), events (e1..) and
 * the itinerary's refs (a1..).
 */
const readPlan = (data, { targets, lookup }) => {
  const answered = new Map();
  for (const raw of Array.isArray(data?.days) ? data.days : []) {
    if (Number.isInteger(raw?.dayNumber) && !answered.has(raw.dayNumber)) answered.set(raw.dayNumber, raw);
  }
  let keyCount = 0;
  return targets.map((target) => {
    const raw = answered.get(target.dayNumber);
    const activities = [];
    for (const item of Array.isArray(raw?.activities) ? raw.activities : []) {
      const title = clip(item?.title, 60);
      if (!title) continue;
      const kind = rules.KINDS.includes(item?.kind) ? item.kind : 'other';
      const start = minutesOf(item?.time);
      const said = Number.isInteger(item?.durationMins) ? item.durationMins : 0;
      const durationMins = said >= 10 && said <= 600 ? said : DEFAULT_MINUTES[kind];
      const pick = clip(item?.pick, 8).toLowerCase();
      const found = lookup.get(pick) ?? null;
      keyCount += 1;
      activities.push({
        key: `k${target.dayNumber}_${keyCount}`,
        title,
        kind,
        start,
        durationMins,
        travelMins: 0,
        untilSunset: item?.untilSunset === true,
        why: clip(item?.why, 90),
        pick: found ? pick : '',
        named: found?.type === 'named',
        namedId: found?.type === 'named' ? pick : null,
        eventDate: found?.type === 'event' ? found.event.date : null,
        keepId: found?.type === 'activity' ? String(found.activity._id) : null,
        keptFrom: found?.type === 'activity' ? { dayNumber: found.day.dayNumber, start: toMinutes(found.activity.time) } : null,
        place: found?.place ?? null,
        icon: found?.type === 'activity' ? found.activity.icon : null,
      });
    }
    return {
      dayNumber: target.dayNumber,
      isoDate: target.isoDate,
      weekday: weekdayOf(target.isoDate),
      sunset: target.sunset,
      title: clip(raw?.title, 40) || `Day ${target.dayNumber}`,
      activities,
    };
  });
};

// ---- Filling in places, drive times and sunsets ------------------------------------------

/**
 * Opening hours for picked places that have none yet (candidates from the
 * week's cache, kept activities), a place for picked events (their venue on
 * Google), drive times between consecutive stops, and each day's sunset.
 */
const enrich = async (days, { group, userId, city, zone, center }) => {
  const acts = days.flatMap((day) => day.activities);

  // Event venues, found once each.
  const venues = [...new Set(acts.filter((a) => a.eventDate && !a.place && a.venueQuery).map((a) => a.venueQuery))].slice(0, 3);
  if (venues.length) {
    const found = await Promise.all(
      venues.map((query) => placeSuggestion.findPlaces({ group, userId, query, max: 1, withDetails: true }).catch(() => ({ places: [] })))
    );
    const byQuery = new Map(venues.map((query, i) => [query, found[i].places[0] ?? null]));
    for (const a of acts) if (a.venueQuery && !a.place) a.place = placeOf(byQuery.get(a.venueQuery));
  }

  // Kept activities: their position from the 29-day store.
  const keptIds = acts.filter((a) => a.place?.placeId && !hasPoint(a.place)).map((a) => a.place.placeId);
  if (keptIds.length) {
    const located = await placeSuggestion.locationsOf(keptIds);
    for (const a of acts) {
      const at = a.place?.placeId ? located.get(a.place.placeId) : null;
      if (at && !hasPoint(a.place)) a.place = { ...a.place, lat: at.lat, lng: at.lng };
    }
  }

  // Opening hours for picked places that have none yet.
  const needHours = [...new Set(acts.filter((a) => a.place?.placeId && a.place.hours === undefined).map((a) => a.place.placeId))].slice(0, MAX_HOURS_LOOKUPS);
  if (needHours.length) {
    const hours = await placeSuggestion.placeHours({ group, userId, placeIds: needHours }).catch(() => new Map());
    for (const a of acts) {
      const got = a.place?.placeId ? hours.get(a.place.placeId) : null;
      if (got && a.place.hours === undefined) a.place = { ...a.place, hours: got.hours, offset: got.offset ?? a.place.offset ?? null, status: got.status };
    }
  }

  // Sunset where the day is, on its date.
  for (const day of days) {
    if (!day.isoDate) {
      day.sunset = null;
      continue;
    }
    const at = day.activities.find((a) => hasPoint(a.place))?.place ?? center;
    if (!hasPoint(at)) continue;
    const offset = Number.isInteger(at.offset) ? at.offset : zoneOffset(day.isoDate, zone);
    day.sunset = sunsetMinutes({ lat: at.lat, lng: at.lng, isoDate: day.isoDate, offsetMinutes: offset });
  }

  await withDriveTimes(days);
  return days;
};

/** Drive minutes from each stop to the next, on every day, asked in one go. */
const withDriveTimes = async (days) => {
  const legs = [];
  for (const day of days) {
    const timed = [...day.activities].filter((a) => a.start !== null).sort((a, b) => a.start - b.start);
    for (const a of day.activities) a.travelMins = 0;
    for (let i = 1; i < timed.length; i += 1) {
      // From the last stop before it that has a place.
      const from = [...timed.slice(0, i)].reverse().find((x) => hasPoint(x.place));
      if (from && hasPoint(timed[i].place)) legs.push({ to: timed[i], points: [from.place, timed[i].place] });
    }
  }
  if (!legs.length) return;
  const minutes = await travel.legMinutes(legs.map((leg) => leg.points));
  legs.forEach((leg, i) => {
    leg.to.travelMins = minutes[i]?.minutes ?? 0;
  });
};

const placeOf = (found) =>
  found
    ? {
        placeId: found.placeId,
        name: found.name,
        address: found.address ?? '',
        lat: found.lat,
        lng: found.lng,
        ...(found.hours !== undefined ? { hours: found.hours, offset: found.offset ?? null, status: found.status ?? null } : {}),
      }
    : null;

// ---- The engine ---------------------------------------------------------------------------

/**
 * Plans `targets` ([{ dayNumber, isoDate, mode: 'new' | 'replace', keep:
 * [refs] }]) for a trip. Resolves to { days, reply, question, usage, model,
 * dropped, problems, sites } where `days` are planned days (see
 * itineraryRules) and `problems` what code could not fix. Throws AiError when
 * the model could not be asked or answered nonsense twice.
 */
const planDays = async ({
  group,
  user,
  zone = DEFAULT_ZONE,
  city,
  tripDays = [],
  targets,
  wishes = '',
  text = '',
  history = [],
  named: namedQueries = [],
  style = 'general',
  tripInfo = {},
  extraFacts = {},
}) => {
  const userId = user._id;
  const goodStyle = STYLES.includes(style) ? style : 'general';
  const list = targets.slice(0, MAX_TARGETS);
  const dates = list.map((t) => t.isoDate).filter(Boolean).sort();
  const countryCode = group.destination?.countryCode || '';

  // Everything the model needs, looked up in parallel.
  const researching = research({ group, userId, city, style: goodStyle, countryCode }).catch((err) => {
    console.error('[planner] research failed:', err.message);
    return { candidates: [], cached: false, sites: 0 };
  });
  let waitTimer;
  const [found, named, eventsFound, destination] = await Promise.all([
    Promise.race([
      researching,
      new Promise((resolve) => {
        waitTimer = setTimeout(() => {
          console.log(`[planner] research for ${city} is slow: planning without it this time`);
          resolve({ candidates: [], cached: false, sites: 0 });
        }, RESEARCH_WAIT_MS);
      }),
    ]).finally(() => clearTimeout(waitTimer)),
    Promise.all(
      [...new Set(namedQueries.map((q) => clip(q, 120)).filter(Boolean))].slice(0, MAX_NAMED).map((query) =>
        placeSuggestion
          .findPlaces({ group, userId, query, max: 1, withDetails: true })
          .then((r) => ({ query, place: r.places[0] ?? null }))
          .catch(() => ({ query, place: null }))
      )
    ),
    dates.length
      ? tripEvents.findEvents({ city, countryCode, from: dates[0], to: dates.at(-1) }).catch(() => ({ events: [] }))
      : Promise.resolve({ events: [] }),
    placeSuggestion.destinationOf(group).catch(() => null),
  ]);

  const candidates = found.candidates.slice(0, MAX_CANDIDATES_SHOWN);
  const points = candidates.filter(hasPoint);
  const center = destination && typeof destination.lat === 'number'
    ? { lat: destination.lat, lng: destination.lon }
    : points.length
      ? { lat: median(points.map((p) => p.lat)), lng: median(points.map((p) => p.lng)) }
      : named.find((n) => hasPoint(n.place))?.place ?? null;

  // Sunset for each target, from the destination's centre, before the model plans.
  for (const target of list) {
    target.sunset = target.isoDate && center
      ? sunsetMinutes({ lat: center.lat, lng: center.lng, isoDate: target.isoDate, offsetMinutes: zoneOffset(target.isoDate, zone) })
      : null;
  }

  const lookup = new Map();
  candidates.forEach((c, i) => {
    lookup.set(`c${i + 1}`, {
      type: 'candidate',
      place: { placeId: c.placeId, name: c.name, address: c.area, lat: c.lat, lng: c.lng, ...(c.live ? { hours: c.live.hours, offset: c.live.offset } : {}) },
    });
  });
  named.forEach((n, i) => lookup.set(`n${i + 1}`, { type: 'named', place: placeOf(n.place), query: n.query }));
  const events = (eventsFound.events ?? []).slice(0, MAX_EVENTS_SHOWN);
  events.forEach((event, i) => lookup.set(`e${i + 1}`, { type: 'event', event, place: null }));
  const { shown, refs } = itineraryFacts(tripDays);
  for (const [ref, { day, activity }] of refs) {
    lookup.set(ref, {
      type: 'activity',
      day,
      activity,
      place: activity.placeId ? { placeId: activity.placeId, name: activity.title, address: activity.location ?? '' } : null,
    });
  }

  const targetNumbers = new Set(list.map((t) => t.dayNumber));
  const visited = tripDays
    .filter((day) => !targetNumbers.has(day.dayNumber))
    .flatMap((day) => day.activities.map((a) => clip(a.title, 60)))
    .concat(tripDays.flatMap((day) => day.activities.filter((a) => a.done === true).map((a) => clip(a.title, 60))))
    .slice(0, MAX_VISITED);

  const facts = {
    trip: {
      destination: clip(city, 120),
      style: goodStyle,
      ...tripInfo,
    },
    itinerary: shown,
    targets: list.map((t) => ({
      dayNumber: t.dayNumber,
      date: t.isoDate ?? null,
      weekday: t.isoDate ? WEEKDAYS[weekdayOf(t.isoDate)] : null,
      sunset: t.sunset === null || t.sunset === undefined ? null : hhmmOf(t.sunset),
      plan: t.mode === 'replace' ? 'replace the whole day' : t.mode === 'rearrange' ? 'rearrange the day' : 'a new day',
      ...(t.keep?.length ? { keep: t.keep } : {}),
    })),
    wishes: clip(wishes, 1000),
    named: named.map((n, i) => ({
      id: `n${i + 1}`,
      name: n.place?.name ?? n.query,
      area: n.place ? shortAddress(n.place.address) : '',
      found: Boolean(n.place),
    })),
    candidates: candidates.map((c, i) => ({
      id: `c${i + 1}`,
      name: c.name,
      area: c.area,
      category: c.category,
      famousFor: c.famousFor,
      recommendedBy: c.mentions,
      ...(c.famous ? { famous: true } : {}),
    })),
    events: events.map((e, i) => ({ id: `e${i + 1}`, title: e.title, date: e.date, time: e.time, venue: e.venue, area: e.area })),
    visited,
    ...extraFacts,
  };

  const model = modelOf();
  let usage = null;
  const ask = async (extra = {}) => {
    const result = await outside.respond(
      planRequest({ model, facts, history, text: text || wishes, userId, targets: list.length, ...extra }),
      PLAN_TIMEOUT_MS
    );
    usage = addUsage(usage, result.usage);
    return result;
  };

  const settle = async (data) => {
    const days = readPlan(data, { targets: list, lookup });
    for (const a of days.flatMap((d) => d.activities)) {
      const hit = lookup.get(a.pick);
      if (hit?.type === 'event' && !a.place) a.venueQuery = [hit.event.venue, hit.event.area, city].filter(Boolean).join(', ');
    }
    await enrich(days, { group, userId, city, zone, center });
    // "Until sunset" ends at that day's sunset: code sets it, the model is not asked again for it.
    for (const day of days) {
      if (day.sunset === null || day.sunset === undefined) continue;
      for (const a of day.activities) {
        if (a.untilSunset && a.start !== null && day.sunset - a.start >= 30) a.durationMins = day.sunset - a.start;
      }
    }
    const otherPlaceIds = new Map(
      tripDays
        .filter((day) => !targetNumbers.has(day.dayNumber))
        .flatMap((day) => day.activities.filter((a) => a.placeId).map((a) => [a.placeId, day.dayNumber]))
    );
    const problems = [
      ...days.flatMap((day) => (day.activities.length ? rules.checkDay(day) : [{ code: 'EMPTY', key: null, text: `Day ${day.dayNumber}: plan this day.` }])),
      ...rules.checkPlan(days, { named: facts.named, otherPlaceIds }),
    ];
    return { days, problems };
  };

  const first = await ask();
  const question = clip(first.data?.question, 300);
  if (question && !(first.data?.days ?? []).length) {
    return { days: [], reply: question, question, usage, model: first.aiModel ?? model, dropped: [], problems: [], sites: found.sites };
  }

  let answer = first;
  let { days, problems } = await settle(first.data);
  if (problems.length) {
    try {
      const second = await ask({ problems: problems.slice(0, 25).map((p) => p.text), previous: first.data });
      const again = await settle(second.data);
      // The second answer only if it is no worse.
      if (again.problems.length <= problems.length && again.days.some((d) => d.activities.length)) {
        answer = second;
        ({ days, problems } = again);
      }
    } catch (err) {
      if (!(err instanceof AiError)) throw err;
      console.error(`[planner] the fix call failed (${err.kind}); fixing in code`);
    }
  }

  // What is left, code fixes; drive times again for anything that moved.
  const dropped = [];
  days = days.map((day) => {
    const fixed = rules.fixDay(day);
    dropped.push(...fixed.dropped);
    return fixed.day;
  });
  await withDriveTimes(days);
  days = days.map((day) => rules.fixDay(day).day);
  const left = days.flatMap((day) => rules.checkDay(day));
  if (left.length) console.log(`[planner] ${left.length} soft problem(s) left after fixing: ${left.map((p) => p.code).join(', ')}`);

  return {
    days,
    reply: clip(answer.data?.reply, 220),
    question: '',
    usage,
    model: answer.aiModel ?? model,
    dropped,
    problems: left,
    sites: found.sites,
  };
};

// ---- Turning planned days into what is shown and saved ---------------------------------

/** One planned activity as it is saved on an ItineraryDay. */
const toSaved = (a) => {
  const end = a.start === null ? null : a.start + (a.durationMins || 0);
  return {
    time: to12(a.start),
    endTime: end === null ? '' : to12(Math.min(end, 23 * 60 + 59)),
    title: clip(a.title, 200),
    location: clip(a.place ? shortAddress(a.place.address) || a.place.name : '', 200),
    icon: a.icon || ICON_BY_KIND[a.kind] || 'location-outline',
    note: clip(a.why, 300),
    placeId: a.place?.placeId ?? '',
    done: null,
  };
};

const placeToClient = (place) =>
  place && place.placeId
    ? { placeId: place.placeId, name: place.name, address: place.address ?? '', lat: place.lat ?? null, lng: place.lng ?? null }
    : null;

/**
 * One planned day as the app shows it (brief, section 5). `before`: the day
 * it replaces, if any, and `all`: every day of the trip as it stands, to say
 * which stops stayed, moved or are new.
 */
const toClientDay = (day, { status, before = null, all = [] }) => {
  const previous = new Map();
  for (const old of all) {
    for (const activity of old.activities ?? []) {
      const entry = { dayNumber: old.dayNumber, start: toMinutes(activity.time), activityId: String(activity._id) };
      if (activity.placeId) previous.set(`p:${activity.placeId}`, entry);
      previous.set(`t:${norm(activity.title)}`, entry);
      previous.set(`i:${activity._id}`, entry);
    }
  }
  const activities = [...day.activities]
    .sort((a, b) => (a.start ?? 99999) - (b.start ?? 99999))
    .map((a) => {
      const was =
        (a.keepId && previous.get(`i:${a.keepId}`)) ||
        (a.place?.placeId && previous.get(`p:${a.place.placeId}`)) ||
        previous.get(`t:${norm(a.title)}`) ||
        null;
      let state = 'new';
      if (was) {
        const sameDay = was.dayNumber === (before?.dayNumber ?? day.dayNumber);
        state = sameDay && was.start === a.start ? 'same' : 'moved';
      }
      return {
        activityId: was && state === 'same' && a.keepId ? a.keepId : '',
        title: a.title,
        time: a.start === null ? '' : hhmmOf(a.start),
        durationMins: a.durationMins,
        travelMins: a.travelMins || 0,
        status: state,
        ...(state === 'moved' ? { from: { dayNumber: was.dayNumber, time: was.start === null ? '' : hhmmOf(was.start) } } : {}),
        place: placeToClient(a.place),
        why: a.why,
      };
    });
  return {
    dayNumber: day.dayNumber,
    date: day.isoDate ?? null,
    title: day.title,
    status,
    activities,
  };
};

// ---- Plan with AI --------------------------------------------------------------------------

const NAMED_SCHEMA = {
  type: 'object',
  properties: { named: { type: 'array', maxItems: MAX_NAMED, items: { type: 'string' } } },
  required: ['named'],
  additionalProperties: false,
};

/**
 * The real places a traveller's notes name ("lunch at Britto's, a night at
 * Tito's Lane"), each with its area, to look up on Google. One short call;
 * none when there are no notes. Resolves to [string].
 */
const namedFrom = async ({ notes, city, userId }) => {
  const text = clip(notes, 1000);
  if (!text) return [];
  try {
    const result = await outside.respond(
      {
        model: modelOf(),
        instructions: [
          'The input is what a traveller wrote about their trip, and the destination.',
          'List each real, specific place it names (a restaurant, club, bar, beach, sight, shop, venue), with its area and the destination, as you would search Google Maps ("Britto\'s Baga Goa").',
          'Leave out general wishes ("a beach every day", "famous lunches", "go karting"). Answer only with the JSON the format asks for; an empty list is fine.',
        ].join('\n'),
        input: `Destination: ${clip(city, 120)}\nNotes: ${text}`,
        reasoning: { effort: 'low' },
        text: { verbosity: 'low', format: { type: 'json_schema', name: 'named_places', strict: true, schema: NAMED_SCHEMA } },
        max_output_tokens: 1500,
        store: false,
      },
      20 * 1000
    );
    return (Array.isArray(result?.data?.named) ? result.data.named : []).map((n) => clip(n, 120)).filter(Boolean).slice(0, MAX_NAMED);
  } catch (err) {
    if (!(err instanceof AiError)) throw err;
    return [];
  }
};

const styleFromPrefs = (prefs) => {
  const notes = String(prefs.notes ?? '').toLowerCase();
  if (/bachelorette|hen party|hens? night/.test(notes)) return 'bachelorette';
  if (/bachelor|stag party|stag do/.test(notes)) return 'bachelor';
  if (/honeymoon/.test(notes)) return 'honeymoon';
  const byTravellers = { friends: 'friends', couple: 'couple', family_kids: 'kids', with_elders: 'family', solo: 'general' };
  return byTravellers[prefs.travellers] ?? 'general';
};

/**
 * Plan with AI through the smart planner (brief, 12 Dec: the form uses the
 * same planner rules, and its notes are the most important input: everything
 * they name is in the plan). `job`: the ItineraryJob row; `group`: the group,
 * for its destination and name. Resolves to { days (ready to save, as the
 * sanitizer gives them, with place IDs), usage, model }. Throws AiError like
 * ai.generateItinerary.
 */
const planForJob = async ({ job, group, stays = [], attractions = [], zone = DEFAULT_ZONE }) => {
  const resolved = job.resolved;
  const prefs = job.prefs ?? {};
  const city = resolved.destination;
  const user = { _id: job.requestedBy };
  // A destination typed on the form, not the group's: looked up as text.
  const where = city === group.location ? group : { ...group, location: city, destination: null };
  const start = resolved.startDate ? new Date(resolved.startDate).toISOString().slice(0, 10) : null;
  const targets = Array.from({ length: resolved.days }, (_, i) => ({
    dayNumber: i + 1,
    isoDate: start ? addDays(start, i) : null,
    mode: 'new',
  }));
  const { destination, days: _days, dates: _dates, organiserNotes, ...preferences } = aiItineraryPrompt.buildFacts({ resolved, prefs, stays, attractions });
  const named = await namedFrom({ notes: prefs.notes, city, userId: user._id });

  const planned = await planDays({
    group: where,
    user,
    zone,
    city,
    tripDays: [],
    targets,
    wishes: organiserNotes || '',
    text: organiserNotes ? `Plan the whole trip. Most important: ${organiserNotes}` : 'Plan the whole trip.',
    named,
    style: styleFromPrefs(prefs),
    tripInfo: {
      startDate: start,
      endDate: start ? addDays(start, resolved.days - 1) : null,
      days: resolved.days,
      going: resolved.groupSize ?? null,
      groupName: clip(group.name, 60),
      description: clip(group.description, 300),
    },
    extraFacts: { preferences },
  });
  if (planned.question || !planned.days.some((day) => day.activities.length)) throw new AiError('BAD_OUTPUT', { billed: true, usage: planned.usage });

  const saved = planned.days.map((day) => ({
    title: day.title,
    activities: [...day.activities].sort((a, b) => (a.start ?? 99999) - (b.start ?? 99999)).map(toSaved),
  }));
  const days = sanitizeItinerary({ days: saved }, { dayCount: resolved.days, startDate: resolved.startDate });
  // The sanitizer keeps only what the AI planner writes: the place IDs go back on by title.
  days.forEach((day) => {
    const source = saved.find((s) => s.title.slice(0, 120).trim() === day.title) ?? saved[day.dayNumber - 1];
    for (const activity of day.activities) {
      const match = source?.activities.find((a) => a.title === activity.title && a.placeId);
      if (match) activity.placeId = match.placeId;
    }
  });
  return { days, usage: planned.usage, model: planned.model };
};

module.exports = {
  outside,
  planDays,
  planForJob,
  namedFrom,
  styleFromPrefs,
  research,
  mergeResearch,
  readPlan,
  toSaved,
  toClientDay,
  toMinutes,
  zoneOffset,
  isFamous,
  shortAddress,
  ICON_BY_KIND,
  DEFAULT_MINUTES,
  MAX_TARGETS,
  CANDIDATE_TTL_MS,
  STYLES,
  addDays,
};
