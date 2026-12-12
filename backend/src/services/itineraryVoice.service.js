const env = require('../config/env');
const integrations = require('../integrations/store');
const AssistantLog = require('../models/AssistantLog');
const ItineraryDay = require('../models/ItineraryDay');
const ItineraryUndo = require('../models/ItineraryUndo');
const ApiError = require('../utils/ApiError');
const { isGroupAdmin } = require('../utils/groupAdmins');
const { timeToMinutes, sortByTime } = require('../utils/itineraryTime');
const { instantOf, wallClock } = require('../utils/taskRules');
// Called as realtime.emitToGroup(...), never destructured, so tests can swap the function.
const realtime = require('../realtime/socket');
const ai = require('./ai.service');
const groupService = require('./group.service');
const messageService = require('./message.service');
const walletService = require('./wallet.service');
const aiItineraryService = require('./aiItinerary.service');
const placeSuggestion = require('./placeSuggestion.service');
const tripEvents = require('./tripEvents.service');
const dayPlans = require('./itineraryDayPlan.service');
const { buildFacts, buildRequest, ACTIONS, SUGGEST_KINDS, MAX_CHANGES } = require('./itineraryVoice.prompt');

/**
 * Changing a trip's itinerary with Tell Daizo (Rishi's brief, 11 Dec 2026:
 * "Change the itinerary with Tell Daizo"). It replaces the separate AI planner
 * chat screen: same idea, inside Tell Daizo.
 *
 *   ask     a request in, one draft of kind "itinerary" out: `changes` (swap,
 *           add, remove, move, update) and/or `suggestions` (real venues from
 *           Google, real events from a web search), or a question back.
 *           Nothing is saved. Free: no credits, but members who could not pay
 *           for the apply are told so first (402), and there is a daily cap.
 *   commit  group admins only (403 ITINERARY_ADMIN_ONLY): applies the changes
 *           and the picked suggestions, charged like one AI replan, and keeps
 *           the days as they were for 24 hours.
 *   undo    puts those days back exactly as they were.
 *
 * Places are real: every named place is looked up on Google Places; when
 * nothing is found the name the member said is kept and `place` is null.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 30 * 1000;
const UNDO_MS = 24 * 60 * 60 * 1000;
const DEFAULT_ASKS_PER_DAY = 30;
const DEFAULT_MODEL = 'gpt-6.1-terra';
const DEFAULT_MINUTES = 60;
const MAX_SUGGESTIONS = 5;
const MAX_PLACE_LOOKUPS = 5;
const MAX_TITLE = 200;
const MAX_LOCATION = 200;
const DAY_END = 24 * 60;
const UNREADABLE = new Set(['REFUSED', 'TRUNCATED', 'BAD_OUTPUT', 'EMPTY']);

const NO_DAYS_REPLY = 'This trip has no itinerary yet. Plan it first, then tell me what to change.';
const UNCLEAR_REPLY = "Sorry, I couldn't work that out. Try saying it another way.";
const NOTHING_REPLY = 'Try: swap Panaji market for Burger Factory Cafe on day 1.';

const refuseInTests = () => {
  throw new Error('No outside calls in tests: mock itineraryVoice.service outside.respond');
};

// Every call that leaves the server goes through here, so tests replace it.
const outside = {
  respond: env.nodeEnv === 'test' ? refuseInTests : (body) => ai.respondOnce(body, { timeoutMs: TIMEOUT_MS }),
};

// ---- Times -----------------------------------------------------------------------

const pad = (n) => String(n).padStart(2, '0');
const hhmmOf = (minutes) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
const minutesOf = (hhmm) => {
  const match = /^(\d{2}):(\d{2})$/.exec(String(hhmm ?? ''));
  if (!match) return null;
  const [h, m] = [Number(match[1]), Number(match[2])];
  return h <= 23 && m <= 59 ? h * 60 + m : null;
};
// "9:30 AM" (or anything timeToMinutes reads) -> "09:30"; "" when there is no time.
const to24 = (saved) => {
  const minutes = timeToMinutes(saved ?? '');
  return Number.isFinite(minutes) && minutes < DAY_END && String(saved ?? '').trim() ? hhmmOf(minutes) : '';
};
// "21:30" -> "9:30 PM", the way the app and the AI planner save times.
const to12 = (hhmm) => {
  const minutes = minutesOf(hhmm);
  if (minutes === null) return '';
  const h = Math.floor(minutes / 60);
  return `${((h + 11) % 12) + 1}:${pad(minutes % 60)} ${h >= 12 ? 'PM' : 'AM'}`;
};
const roundUp = (minutes, step = 15) => Math.ceil(minutes / step) * step;

const addUsage = (a, b) => {
  if (!b) return a ?? null;
  if (!a) return { ...b };
  const out = { ...a };
  for (const [key, value] of Object.entries(b)) if (typeof value === 'number') out[key] = (out[key] ?? 0) + value;
  return out;
};

// "2026-12-18" for a day, from the day itself or the trip's start date.
const isoOf = (date) => (date ? new Date(date).toISOString().slice(0, 10) : null);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

// "2026-12-18T22:00:00+05:30": a local day and time in `zone`, with its offset.
const isoAt = (isoDate, hhmm, zone) => {
  const minutes = minutesOf(hhmm);
  if (!isoDate || minutes === null) return null;
  const wall = Date.parse(`${isoDate}T00:00:00Z`) + minutes * 60 * 1000;
  const at = instantOf(wall, zone);
  const offset = Math.round((wallClock(at, zone) - at.getTime()) / 60000);
  const sign = offset < 0 ? '-' : '+';
  return `${isoDate}T${hhmm}:00${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
};

const nice = (hhmm) => to12(hhmm) || hhmm;

// ---- Small helpers ---------------------------------------------------------------

const clip = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const idOf = (value) => String(value?._id ?? value);

// "Shop 4, Calangute Road, Candolim, Goa 403515, India" -> "Candolim, Goa"
const shortAddress = (address) => {
  const parts = String(address ?? '')
    .split(',')
    .map((part) => part.replace(/\b\d{5,6}\b/g, '').trim())
    .filter(Boolean);
  if (parts.length > 1 && /^(india|indonesia|thailand|uae|united arab emirates|sri lanka|nepal|bhutan|maldives|vietnam|singapore|malaysia)$/i.test(parts.at(-1))) parts.pop();
  return parts.slice(-2).join(', ');
};

const placeToClient = (place) =>
  place ? { placeId: place.placeId, name: place.name, address: place.address, lat: place.lat, lng: place.lng } : null;

const mapsUrl = (place) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.name)}&query_place_id=${encodeURIComponent(place.placeId)}`;

// Kilometres between two points (haversine).
const kmBetween = (a, b) => {
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
};

const ICON_RULES = [
  [/night_club|nightclub|\bclub\b|\bparty\b|\bdj\b/i, 'musical-notes-outline'],
  [/concert|live_music|\bgig\b|music/i, 'musical-notes-outline'],
  [/\bbar\b|\bpub\b|brewery|beer/i, 'beer-outline'],
  [/wine/i, 'wine-outline'],
  [/cafe|coffee|bakery/i, 'cafe-outline'],
  [/fast_food|burger|pizza/i, 'fast-food-outline'],
  [/restaurant|food|dinner|lunch|breakfast|brunch|meal/i, 'restaurant-outline'],
  [/museum|library|gallery/i, 'library-outline'],
  [/beach|lake|river|waterfall/i, 'water-outline'],
  [/park|garden|trek|hike|nature/i, 'leaf-outline'],
  [/market|mall|shop/i, 'bag-handle-outline'],
  [/festival|show|theatre|theater|ticket/i, 'ticket-outline'],
  [/hotel|resort|lodging|check.?in/i, 'bed-outline'],
];
const iconFor = (types, title, fallback = 'location-outline') => {
  const text = `${(types ?? []).join(' ')} ${title ?? ''}`;
  return ICON_RULES.find(([pattern]) => pattern.test(text))?.[1] ?? fallback;
};

// ---- Errors and checks -------------------------------------------------------------

const adminOnly = () =>
  new ApiError(403, 'Only a group admin can change the itinerary.', { code: 'ITINERARY_ADMIN_ONLY' });
const tripOnly = () =>
  new ApiError(400, 'Only trip groups have an itinerary.', { code: 'TRIP_ONLY' });

const asksPerDay = () => {
  const perDay = Number(integrations.openai().itineraryChatsPerDay);
  return Number.isFinite(perDay) && perDay >= 0 ? perDay : DEFAULT_ASKS_PER_DAY;
};

/**
 * Before anything is paid for: the daily cap (asking is free, so it has one),
 * and whether this member could pay for the apply. The same 402 the AI
 * planner gives, so the app shows the same "get credits" sheet before any
 * preview (brief, section 4).
 */
const assertMayAsk = async (userId) => {
  const cap = asksPerDay();
  const used = await AssistantLog.countDocuments({
    user: userId,
    kinds: 'itinerary',
    createdAt: { $gte: new Date(Date.now() - DAY_MS) },
  });
  if (used >= cap) {
    throw new ApiError(429, "You have reached today's limit for changing the itinerary with Tell Daizo. Try again tomorrow.", {
      code: 'AI_LIMIT',
      data: { scope: 'user' },
    });
  }
  const price = walletService.priceOf(await walletService.getSettings(), 'ai_itinerary');
  if (!(price > 0)) return;
  const balance = Math.max(await walletService.balanceOf(userId), 0);
  if (balance < price) {
    throw new ApiError(402, `This needs ${price} credits. You have ${balance}.`, {
      code: 'NO_CREDITS',
      data: { needed: price, balance, feature: 'ai_itinerary' },
    });
  }
};

// A trip request without being asked from the itinerary: clear enough to skip
// the general understanding step. Anything else still reaches the itinerary
// when that step says so (assistantBrain kind "itinerary").
const looksLikeItinerary = (text) =>
  /\b(itinerary|instead of|day\s*(\d+|one|two|three|four|five|six|seven))\b/i.test(String(text ?? '')) ||
  /\b(din|dinn?)\s*\d+\b/i.test(String(text ?? ''));

// ---- The trip as it stands -----------------------------------------------------------

/**
 * The trip's days as plain objects with `isoDate`, and its dates: the days'
 * own dates, else the group's start date counted on. Null dates when the trip
 * has none.
 */
const loadTrip = async (group) => {
  const days = await ItineraryDay.find({ group: group._id }).sort({ dayNumber: 1 }).lean();
  const start = isoOf(group.startDate);
  for (const day of days) day.isoDate = isoOf(day.date) ?? (start ? addDays(start, day.dayNumber - 1) : null);
  const dated = days.filter((day) => day.isoDate).map((day) => day.isoDate).sort();
  let tripDates = null;
  if (start && group.totalDays) tripDates = { from: start, to: addDays(start, group.totalDays - 1) };
  else if (dated.length) tripDates = { from: dated[0], to: dated.at(-1) };
  return { days, tripDates };
};

const todayIn = (zone) => new Date(wallClock(new Date(), zone)).toISOString().slice(0, 10);

// ---- Working out the changes (pure, exported for tests) ---------------------------------

/**
 * The model's changes, checked against the trip: known actions, refs and day
 * numbers only, one change per activity, times as "HH:mm". Resolves to a list
 * of intents: { action, day, activity (null for add), toDay, time,
 * durationMins, title, placeQuery }.
 */
const readChanges = (raw, { refs, days }) => {
  const byNumber = new Map(days.map((day) => [day.dayNumber, day]));
  const seen = new Set();
  const out = [];
  for (const change of Array.isArray(raw) ? raw : []) {
    if (out.length >= MAX_CHANGES) break;
    if (!ACTIONS.includes(change?.action)) continue;
    const time = minutesOf(change.time) === null ? '' : change.time;
    const durationMins = Number.isInteger(change.durationMins) && change.durationMins > 0 && change.durationMins <= 16 * 60 ? change.durationMins : 0;
    const title = clip(change.title, 60);
    const placeQuery = clip(change.placeQuery, 120);
    if (change.action === 'add') {
      const day = byNumber.get(change.day);
      if (!day || !(title || placeQuery)) continue;
      out.push({ action: 'add', day, activity: null, toDay: null, time, durationMins, title, placeQuery });
      continue;
    }
    const ref = typeof change.ref === 'string' ? change.ref.trim() : '';
    const target = refs.get(ref);
    if (!target || seen.has(ref)) continue;
    const toDay = change.action === 'move' && change.toDay && change.toDay !== target.day.dayNumber ? byNumber.get(change.toDay) ?? null : null;
    if (change.action === 'move' && change.toDay && change.toDay !== target.day.dayNumber && !toDay) continue;
    if (change.action === 'replace' && !(title || placeQuery)) continue;
    if (change.action === 'move' && !time && !toDay) continue;
    if (change.action === 'update' && !time && !title && !durationMins) continue;
    // Only a change that is used counts as this activity's one change.
    seen.add(ref);
    out.push({ action: change.action, day: target.day, activity: target.activity, toDay, time, durationMins, title, placeQuery });
  }
  return out;
};

const spanOf = (activity) => {
  const start = minutesOf(to24(activity.time));
  if (start === null) return { start: null, minutes: DEFAULT_MINUTES };
  const end = minutesOf(to24(activity.endTime));
  return { start, minutes: end !== null && end > start ? end - start : DEFAULT_MINUTES };
};

/**
 * The ops for some intents with their places found: what the app shows
 * (`action`, `dayId`, `dayNumber`, `activityId`, `before`, `after`) plus
 * `write`, the fields saved. `places` maps a placeQuery to a Google place or
 * null.
 */
const opsFor = (intents, places) =>
  intents.map((intent) => {
    const { action, day, activity } = intent;
    const place = intent.placeQuery ? places.get(intent.placeQuery) ?? null : null;
    const span = activity ? spanOf(activity) : { start: null, minutes: DEFAULT_MINUTES };
    const beforeTime = activity ? to24(activity.time) : '';
    const time = intent.time || beforeTime;
    const minutes = intent.durationMins || (action === 'add' ? DEFAULT_MINUTES : span.minutes);
    const title = intent.title || place?.name || activity?.title || '';
    const start = minutesOf(time);
    const end = start === null ? null : Math.min(start + minutes, DAY_END - 1);
    // An end time is written only where one makes sense: a length was said,
    // or the activity had one.
    const hadEnd = Boolean(activity && to24(activity.endTime));
    const writeEnd = start !== null && (intent.durationMins || hadEnd) ? to12(hhmmOf(end)) : '';
    const toDay = intent.toDay ?? null;

    const op = {
      action,
      dayId: idOf(day._id),
      dayNumber: day.dayNumber,
      activityId: activity ? idOf(activity._id) : null,
      before: activity ? { title: activity.title, time: beforeTime } : null,
      after: null,
      span: start === null ? null : { start, end },
      toDayId: toDay ? idOf(toDay._id) : null,
      write: null,
      // A place the member named that Google did not find.
      missing: intent.placeQuery && !place ? intent.title || intent.placeQuery : null,
    };
    if (action === 'remove') return op;

    op.after = {
      title,
      time,
      durationMins: start === null ? null : minutes,
      ...(place || intent.placeQuery ? { place: placeToClient(place) } : {}),
      ...(toDay ? { dayNumber: toDay.dayNumber } : {}),
    };
    if (action === 'move' || (action === 'update' && !intent.title)) {
      op.write = { time: to12(time) || activity.time, endTime: writeEnd || (hadEnd ? activity.endTime : '') };
      if (action === 'update' && intent.title) op.write.title = clip(intent.title, MAX_TITLE);
    } else if (action === 'update') {
      op.write = { title: clip(title, MAX_TITLE), time: to12(time) || activity.time, endTime: writeEnd || (hadEnd ? activity.endTime : '') };
    } else {
      // replace / add: a new activity, at the given place when one was found.
      op.write = {
        title: clip(title, MAX_TITLE),
        time: to12(time),
        endTime: writeEnd,
        location: clip(place ? shortAddress(place.address) || place.name : activity?.location ?? '', MAX_LOCATION),
        icon: iconFor(place?.types, title, action === 'replace' ? activity.icon || 'location-outline' : 'location-outline'),
        note: '',
        placeId: place?.placeId ?? '',
        done: null,
      };
    }
    return op;
  });

/**
 * The activities that a fuller day pushes later (brief: "If a swap or add makes
 * the day overlap, shift the later activities and include those as move
 * changes"). For every day the ops touch, the day is laid out as it would be,
 * and an activity nobody asked to change that now starts before something new
 * or changed ends is moved to just after it (to the next quarter hour), with
 * its length kept. Overlaps that were already there are left alone, as are
 * activities marked done. Resolves to the extra move ops.
 */
const shiftsFor = (ops, daysById) => {
  const extra = [];
  const touched = new Set(ops.flatMap((op) => [op.dayId, op.toDayId].filter(Boolean)));
  const changedIds = new Set(ops.map((op) => op.activityId).filter(Boolean));
  for (const dayId of touched) {
    const day = daysById.get(dayId);
    if (!day) continue;
    const items = [];
    for (const activity of day.activities ?? []) {
      if (changedIds.has(idOf(activity._id))) continue;
      const span = spanOf(activity);
      if (span.start === null) continue;
      items.push({ activity, start: span.start, end: span.start + span.minutes, changed: false });
    }
    for (const op of ops) {
      if (op.action === 'remove' || !op.span) continue;
      const lands = op.toDayId ?? op.dayId;
      if (lands !== dayId) continue;
      items.push({ activity: null, start: op.span.start, end: op.span.end, changed: true });
    }
    items.sort((a, b) => a.start - b.start || (a.changed ? -1 : 1));
    let lastEnd = -1;
    let lastChanged = false;
    for (const item of items) {
      if (!item.changed && item.activity.done !== true && lastChanged && item.start < lastEnd) {
        const length = item.end - item.start;
        const start = roundUp(lastEnd);
        if (start + length < DAY_END) {
          const time = hhmmOf(start);
          const hadEnd = Boolean(to24(item.activity.endTime));
          extra.push({
            action: 'move',
            dayId,
            dayNumber: day.dayNumber,
            activityId: idOf(item.activity._id),
            before: { title: item.activity.title, time: hhmmOf(item.start) },
            after: { title: item.activity.title, time, durationMins: length },
            span: { start, end: start + length },
            toDayId: null,
            write: { time: to12(time), endTime: hadEnd ? to12(hhmmOf(start + length)) : '' },
            missing: null,
            shifted: true,
          });
          item.start = start;
          item.end = start + length;
          item.changed = true;
        }
      }
      if (item.end > lastEnd) {
        lastEnd = item.end;
        lastChanged = item.changed;
      } else if (item.changed && item.end === lastEnd) {
        lastChanged = true;
      }
    }
  }
  return extra;
};

// What the app gets for an op.
const opToClient = (op) => ({
  action: op.action,
  dayId: op.dayId,
  dayNumber: op.dayNumber,
  activityId: op.activityId,
  before: op.before,
  after: op.after,
});

// "Swapped Panaji market for Burger Factory Cafe on day 1 at 11:00 AM. Lunch moves to 1:15 PM."
const describe = (ops) => {
  const main = ops.filter((op) => !op.shifted);
  const shifted = ops.filter((op) => op.shifted);
  const lines = main.slice(0, 3).map((op) => {
    const at = op.after?.time ? ` at ${nice(op.after.time)}` : '';
    if (op.action === 'replace') return `Swapped ${op.before.title} for ${op.after.title} on day ${op.dayNumber}${at}.`;
    if (op.action === 'add') return `Added ${op.after.title} on day ${op.dayNumber}${at}.`;
    if (op.action === 'remove') return `Removed ${op.before.title} from day ${op.dayNumber}.`;
    if (op.action === 'move') {
      const to = op.after.dayNumber ? ` to day ${op.after.dayNumber}` : '';
      return `${op.before.title} moves${to}${at}.`;
    }
    return `Changed ${op.before.title} on day ${op.dayNumber}${at}.`;
  });
  if (main.length > 3) lines.push(`And ${main.length - 3} more change${main.length - 3 === 1 ? '' : 's'}.`);
  if (shifted.length) {
    const moved = shifted.slice(0, 2).map((op) => `${op.before.title} moves to ${nice(op.after.time)}`);
    lines.push(`${moved.join(', ')}${shifted.length > 2 ? ` and ${shifted.length - 2} more` : ''}.`);
  }
  const missing = main.map((op) => op.missing).filter(Boolean);
  if (missing.length) lines.push(`I couldn't find ${missing.join(' or ')} on Google Maps, so I kept the name you said.`);
  return lines.join(' ');
};

// What the next turn of the conversation needs to know about this one.
const summaryOf = (reply, ops, suggestions) => {
  const parts = [reply];
  if (ops.length) parts.push(`Proposed: ${ops.map((op) => `${op.action} day ${op.dayNumber} ${op.before?.title ?? ''}${op.after ? ` -> ${op.after.title} ${op.after.time}` : ''}`).join('; ')}`);
  if (suggestions.length) parts.push(`Suggested: ${suggestions.map((s) => s.title).join('; ')}`);
  return parts.join('\n');
};

// ---- Suggestions -----------------------------------------------------------------------

const EVENT_FILTERS = [
  [/concert|gig|live music|band|music/i, ['concert', 'live_music']],
  [/party|club|night|dj|rave/i, ['party', 'nightlife', 'live_music']],
  [/festival|fest|carnival/i, ['festival']],
  [/show|comedy|theat|play|standup|stand-up/i, ['show']],
  [/match|sport|cricket|football/i, ['sports']],
  [/market|bazaar/i, ['market']],
];
const categoriesFor = (query) => EVENT_FILTERS.find(([pattern]) => pattern.test(query))?.[1] ?? null;
const CATEGORY_WORDS = {
  concert: 'Concert',
  live_music: 'Live music',
  party: 'Party',
  nightlife: 'Night out',
  festival: 'Festival',
  show: 'Show',
  sports: 'Match',
  market: 'Market',
  other: 'Event',
};

// The last thing on a day that starts by `minutes`, for "Fits after your 7:30 PM dinner".
const before = (day, minutes) => {
  let found = null;
  for (const activity of day?.activities ?? []) {
    const start = minutesOf(to24(activity.time));
    if (start !== null && start <= minutes && (!found || start >= found.start)) found = { start, activity };
  }
  return found?.activity ?? null;
};

/**
 * Up to 5 suggestions for an open request: events from a web search ("event"),
 * venues from Google ("venue"), or both. Each carries its own `changes` (an
 * add, plus any later activities it pushes), so adding it is one tap.
 * Resolves to { suggestions, notes } where notes explain an empty answer.
 */
const suggestionsFor = async ({ suggest, group, days, tripDates, user, zone }) => {
  const kind = SUGGEST_KINDS.includes(suggest?.kind) ? suggest.kind : 'none';
  if (kind === 'none') return { suggestions: [], notes: [] };
  const query = clip(suggest.query, 60) || 'things to do';
  const byNumber = new Map(days.map((day) => [day.dayNumber, day]));
  const today = todayIn(zone);
  const firstOpen = days.find((day) => !day.isoDate || day.isoDate >= today) ?? days[0];
  const wantedDay = byNumber.get(suggest.day) ?? null;
  const time = minutesOf(suggest.time) === null ? '' : suggest.time;
  const city = clip(group.location, 80);
  const notes = [];
  const out = [];

  const withShifts = (day, add) => {
    const op = opsFor([{ action: 'add', day, activity: null, toDay: null, time: add.time, durationMins: add.minutes, title: add.title, placeQuery: '' }], new Map())[0];
    // The place was found already: put it on the op as the app and the save expect.
    if (add.place) {
      op.after.place = placeToClient(add.place);
      op.write.location = clip(shortAddress(add.place.address) || add.place.name, MAX_LOCATION);
      op.write.icon = iconFor(add.place.types, add.title);
      op.write.placeId = add.place.placeId;
    } else if (add.icon) {
      op.write.icon = add.icon;
    }
    return [op, ...shiftsFor([op], new Map([[idOf(day._id), day]]))];
  };

  if (kind === 'event' || kind === 'both') {
    if (!tripDates) {
      notes.push('Add the trip dates so I can look for events while you are there.');
    } else {
      try {
        const { events } = await tripEvents.findEvents({
          city,
          countryCode: group.destination?.countryCode ?? '',
          from: tripDates.from,
          to: tripDates.to,
        });
        const wanted = categoriesFor(query);
        const fitting = events
          .filter((event) => !wanted || wanted.includes(event.category))
          .filter((event) => !wantedDay?.isoDate || event.date === wantedDay.isoDate)
          .slice(0, kind === 'both' ? 3 : MAX_SUGGESTIONS);
        for (const event of fitting) {
          const day = days.find((d) => d.isoDate === event.date);
          if (!day) continue;
          const at = event.time || time || '20:00';
          // eslint-disable-next-line no-await-in-loop
          const found = event.venue ? await placeSuggestion.findPlaces({ group, userId: user._id, query: `${event.venue} ${event.area}`.trim(), max: 1 }) : { places: [] };
          const place = found.places[0] ?? null;
          const ops = withShifts(day, { title: clip(event.title, 60), time: at, minutes: 120, place, icon: 'musical-notes-outline' });
          out.push({
            kind: 'event',
            title: event.title,
            when: isoAt(event.date, at, zone),
            dayNumber: day.dayNumber,
            place: placeToClient(place),
            why: [`${CATEGORY_WORDS[event.category] ?? 'Event'} on day ${day.dayNumber}`, event.venue ? `at ${event.venue}` : ''].filter(Boolean).join(' '),
            url: event.url,
            imageUrl: event.imageUrl ?? null,
            ops,
          });
        }
        if (!fitting.length) notes.push(`I couldn't find any ${query === 'things to do' ? 'events' : query} in ${city} during your trip.`);
      } catch (err) {
        if (!(err instanceof tripEvents.EventsError)) throw err;
        notes.push("I couldn't search for events right now.");
      }
    }
  }

  if (kind === 'venue' || kind === 'both') {
    const day = wantedDay ?? firstOpen;
    const at = time || (/night|club|party|bar|pub/i.test(query) ? '22:30' : /dinner/i.test(query) ? '20:00' : /breakfast/i.test(query) ? '09:00' : /cafe|coffee/i.test(query) ? '16:00' : '18:00');
    const found = await placeSuggestion.findPlaces({ group, userId: user._id, query: `${query} in ${city}`, max: 10, withRating: true });
    if (!found.available) notes.push("I couldn't look up places right now.");
    // Measured from the day's stops whose places are known.
    const known = await placeSuggestion.locationsOf((day?.activities ?? []).map((a) => a.placeId));
    const stops = (day?.activities ?? [])
      .filter((a) => known.has(a.placeId))
      .map((a) => ({ title: a.title, ...known.get(a.placeId) }));
    const ranked = found.places
      .map((place) => {
        const near = typeof place.lat === 'number' && stops.length
          ? stops.map((stop) => ({ stop, km: kmBetween(stop, place) })).sort((a, b) => a.km - b.km)[0]
          : null;
        const score = (place.rating ?? 3.5) * Math.log10(10 + place.ratings) - (near ? Math.min(near.km, 30) * 0.08 : 0);
        return { place, near, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.max(MAX_SUGGESTIONS - out.length, kind === 'both' ? 2 : 3));
    const after = before(day, minutesOf(at));
    for (const { place, near } of ranked) {
      const why = [
        after ? `Fits after your ${nice(to24(after.time))} ${after.title}` : '',
        place.rating ? `Rated ${place.rating.toFixed(1)} on Google (${place.ratings.toLocaleString('en-IN')} reviews)` : '',
        near ? `${near.km < 1 ? 'Under 1' : Math.round(near.km)} km from ${near.stop.title}` : '',
      ].filter(Boolean).join('. ');
      out.push({
        kind: 'venue',
        title: place.name,
        when: day?.isoDate ? isoAt(day.isoDate, at, zone) : null,
        dayNumber: day.dayNumber,
        place: placeToClient(place),
        why,
        url: mapsUrl(place),
        imageUrl: null,
        ops: withShifts(day, { title: place.name, time: at, minutes: 90, place }),
      });
    }
    if (found.available && !ranked.length) notes.push(`I couldn't find a ${query} in ${city} on Google Maps.`);
  }

  return {
    suggestions: out.slice(0, MAX_SUGGESTIONS).map((s, i) => ({ id: `s${i + 1}`, ...s })),
    notes,
  };
};

const suggestionToClient = ({ ops, ...rest }) => ({ ...rest, changes: ops.map(opToClient) });

// ---- ask -------------------------------------------------------------------------------

/**
 * One itinerary request. `followUp` is the earlier draft's entry when the
 * member answered its question or refined it. Resolves to { reply, question,
 * changes, suggestions, plan, history, usage } where `plan` is the server's
 * own copy for commit.
 */
const ask = async ({ user, group, text, zone, followUp = null, onSlow = null }) => {
  if (group.groupType !== 'trip') throw tripOnly();
  const { days, tripDates } = await loadTrip(group);
  const empty = { changes: [], suggestions: [], plan: { ops: [], suggestions: [] }, usage: null };

  const { facts, refs } = buildFacts({ group, days, tripDates, today: todayIn(zone), to24 });
  const openai = integrations.openai();
  const model = openai.assistantModel || DEFAULT_MODEL;
  const history = followUp?.history ?? [];

  let result;
  try {
    result = await outside.respond(buildRequest({ model, facts, history, text, userId: user._id }));
  } catch (err) {
    if (!(err instanceof ai.AiError)) throw err;
    if (UNREADABLE.has(err.kind)) return { ...empty, reply: UNCLEAR_REPLY, question: null, history, usage: err.usage, model };
    console.error(`[itinerary-voice] OpenAI call failed (${err.kind})`);
    throw new ApiError(503, 'Tell Daizo is not available right now. Please try again.', { code: 'ASSISTANT_UNAVAILABLE' });
  }
  const data = result.data ?? {};
  const question = clip(data.question, 300) || null;

  // Whole days (smart planner brief, 12 Dec): add, remove, plan again, plan the trip.
  const dayPlan = question ? null : dayPlans.readDayPlan(data.dayPlan, { days, group });
  if (dayPlan && (days.length || dayPlan.kind === 'plan_trip' || dayPlan.kind === 'add_days')) {
    let planned;
    try {
      planned = await dayPlans.answer({ user, group, days, plan: dayPlan, text, zone, history, onSlow, today: todayIn(zone) });
    } catch (err) {
      if (!(err instanceof ai.AiError)) throw err;
      if (UNREADABLE.has(err.kind)) return { ...empty, reply: UNCLEAR_REPLY, question: null, history, usage: result.usage, model };
      console.error(`[itinerary-voice] planning failed (${err.kind})`);
      throw new ApiError(503, 'Daizo could not plan that right now. Please try again.', { code: 'ASSISTANT_UNAVAILABLE' });
    }
    const usage = addUsage(result.usage, planned.usage);
    const turn = [
      { role: 'user', content: String(text ?? '').slice(0, 1000) },
      {
        role: 'assistant',
        content: [planned.reply, planned.days?.length ? `Proposed: ${planned.days.map((d) => `day ${d.dayNumber} (${d.status}): ${d.activities.map((a) => a.title).join(', ')}`).join('; ')}` : '', planned.removedDays?.length ? `Removing days ${planned.removedDays.join(', ')}` : '']
          .filter(Boolean)
          .join('\n'),
      },
    ];
    if (planned.nothing) {
      return { ...empty, reply: planned.reply, question: planned.question ?? null, history: [...history, ...turn].slice(-8), usage, model: planned.model ?? result.aiModel ?? model };
    }
    return {
      reply: planned.reply,
      question: null,
      changes: planned.changes,
      suggestions: [],
      scope: planned.scope,
      ...(planned.trip ? { trip: planned.trip } : {}),
      days: planned.days,
      removedDays: planned.removedDays,
      plan: { ops: [], suggestions: [], dayPlan: planned.stored },
      history: [...history, ...turn].slice(-8),
      usage,
      model: planned.model ?? result.aiModel ?? model,
    };
  }
  if (!days.length) return { ...empty, reply: NO_DAYS_REPLY, question: null, history: [], usage: result.usage, model: result.aiModel ?? model };

  let ops = [];
  let suggestions = [];
  let notes = [];
  if (!question) {
    const intents = readChanges(data.changes, { refs, days });
    // Every named place looked up once, the first few only.
    const queries = [...new Set(intents.map((intent) => intent.placeQuery).filter(Boolean))].slice(0, MAX_PLACE_LOOKUPS);
    const places = new Map();
    const looked = await Promise.all(
      queries.map((query) => placeSuggestion.findPlaces({ group, userId: user._id, query, max: 1 }))
    );
    queries.forEach((query, i) => places.set(query, looked[i].places[0] ?? null));
    const main = opsFor(
      intents.filter((intent) => !intent.placeQuery || queries.includes(intent.placeQuery) || intent.title),
      places
    );
    const daysById = new Map(days.map((day) => [idOf(day._id), day]));
    ops = [...main, ...shiftsFor(main, daysById)];
    ({ suggestions, notes } = await suggestionsFor({ suggest: data.suggest, group, days, tripDates, user, zone }));
  }

  let reply;
  if (question) reply = question;
  else if (ops.length) reply = describe(ops);
  else reply = clip(data.reply, 200) || NOTHING_REPLY;
  if (!question && suggestions.length && !ops.length) reply = clip(data.reply, 200) || 'Here are some options. Tap Add on the ones you want.';
  if (!question && !suggestions.length && notes.length) reply = [ops.length ? reply : '', ...notes].filter(Boolean).join(' ');

  const turn = [
    { role: 'user', content: String(text ?? '').slice(0, 1000) },
    { role: 'assistant', content: summaryOf(reply, ops, suggestions) },
  ];
  return {
    reply,
    question,
    changes: ops.map(opToClient),
    suggestions: suggestions.map(suggestionToClient),
    plan: { ops, suggestions },
    history: [...history, ...turn].slice(-8),
    usage: result.usage,
    model: result.aiModel ?? model,
  };
};

// ---- commit ------------------------------------------------------------------------------

const memberName = (group, userId) => group.members.find((m) => idOf(m._id) === String(userId))?.name ?? 'Someone';

// "Rishi changed day 1: Panaji market to Burger Factory Cafe"
const chatLineOf = (who, ops) => {
  const main = ops.filter((op) => !op.shifted);
  const parts = main.slice(0, 3).map((op) => {
    if (op.action === 'replace') return `day ${op.dayNumber}: ${op.before.title} to ${op.after.title}`;
    if (op.action === 'add') return `day ${op.dayNumber}: added ${op.after.title}`;
    if (op.action === 'remove') return `day ${op.dayNumber}: removed ${op.before.title}`;
    if (op.action === 'move') return `day ${op.dayNumber}: moved ${op.before.title}${op.after.dayNumber ? ` to day ${op.after.dayNumber}` : ` to ${nice(op.after.time)}`}`;
    return `day ${op.dayNumber}: changed ${op.before.title}`;
  });
  const more = main.length > 3 ? ` and ${main.length - 3} more` : '';
  const text = main.length === 1 ? `${who} changed ${parts[0]}` : `${who} changed the itinerary: ${parts.join('; ')}${more}`;
  return text.slice(0, 300);
};

const snapshotOf = (day) => {
  const plain = day.toObject({ depopulate: true });
  return { _id: plain._id, dayNumber: plain.dayNumber, title: plain.title, date: plain.date, activities: plain.activities };
};

/**
 * Applies a draft: its changes (when the app sent any back), plus the changes
 * of each picked suggestion. Group admins only. The days are kept as they
 * were for 24 hours first; the whole set is written, or, if a write fails,
 * the days are put back and the credits returned. Resolves to { days,
 * applied, creditsUsed, undoUntil }.
 */
const commit = async ({ user, groupId, draftId, plan, edits = {} }) => {
  const group = await groupService.getGroupForMember(groupId, user._id);
  if (group.groupType !== 'trip') throw tripOnly();
  if (!isGroupAdmin(group, user._id)) throw adminOnly();
  await aiItineraryService.assertNotGenerating(groupId);

  // A whole-day plan: applied from the server's own copy; edits.changes is not read (brief, section 6).
  if (plan.dayPlan) {
    return dayPlans.commit({ user, group, draftId, stored: plan.dayPlan, memberName: memberName(group, user._id) });
  }

  const wantChanges = !Array.isArray(edits.changes) || edits.changes.length > 0;
  const picked = new Set(Array.isArray(edits.suggestionIds) ? edits.suggestionIds : []);
  const unknown = [...picked].filter((id) => !plan.suggestions.some((s) => s.id === id));
  if (unknown.length) {
    throw new ApiError(400, 'Some of these suggestions are not part of this plan.', { code: 'UNKNOWN_SUGGESTION', data: { unknown } });
  }
  const chosen = [
    ...(wantChanges ? plan.ops : []),
    ...plan.suggestions.filter((s) => picked.has(s.id)).flatMap((s) => s.ops),
  ];
  if (!chosen.length) throw ApiError.badRequest('Pick something to add first.');

  // Checked against the itinerary as it is now: members may have edited it since.
  const dayIds = [...new Set(chosen.flatMap((op) => [op.dayId, op.toDayId].filter(Boolean)))];
  const days = await ItineraryDay.find({ _id: { $in: dayIds }, group: groupId });
  const dayById = new Map(days.map((day) => [idOf(day._id), day]));
  const usable = chosen.filter((op) => {
    const day = dayById.get(op.dayId);
    if (!day || (op.toDayId && !dayById.get(op.toDayId))) return false;
    return op.action === 'add' || Boolean(day.activities.id(op.activityId));
  });
  if (!usable.length) {
    throw new ApiError(409, 'The itinerary has changed since, so this can no longer be applied. Ask again.', {
      code: 'ITINERARY_OUT_OF_DATE',
    });
  }

  // One charge per draft, however many taps.
  const chargeKey = `tellitin:${draftId}`;
  const charged = await walletService.charge(user._id, { feature: 'ai_itinerary', key: chargeKey, ref: draftId });

  const touched = [...new Set(usable.flatMap((op) => [op.dayId, op.toDayId].filter(Boolean)))].map((id) => dayById.get(id));
  const snapshots = touched.map(snapshotOf);
  const undoUntil = new Date(Date.now() + UNDO_MS);
  try {
    await ItineraryUndo.findOneAndUpdate(
      { group: groupId, draftId },
      { $set: { user: user._id, days: snapshots, expiresAt: undoUntil } },
      { upsert: true }
    );
  } catch (err) {
    if (charged) await walletService.refundQuietly(chargeKey);
    throw err;
  }

  try {
    for (const op of usable) {
      const day = dayById.get(op.dayId);
      if (op.action === 'add') {
        day.activities.push(op.write);
      } else if (op.action === 'remove') {
        day.activities.id(op.activityId).deleteOne();
      } else if (op.action === 'move' && op.toDayId) {
        const activity = day.activities.id(op.activityId);
        const moved = { ...activity.toObject(), ...op.write };
        delete moved._id;
        activity.deleteOne();
        dayById.get(op.toDayId).activities.push(moved);
      } else {
        day.activities.id(op.activityId).set(op.write);
      }
    }
    for (const day of touched) {
      day.activities = sortByTime(day.activities);
      // eslint-disable-next-line no-await-in-loop
      await day.save();
    }
  } catch (err) {
    // Put back whatever was written, give the credits back, and drop the undo copy.
    await Promise.all(
      snapshots.map((snap) =>
        ItineraryDay.updateOne({ _id: snap._id }, { $set: { activities: snap.activities, title: snap.title, date: snap.date } }).catch(() => {})
      )
    );
    if (charged) await walletService.refundQuietly(chargeKey);
    await ItineraryUndo.deleteOne({ group: groupId, draftId }).catch(() => {});
    throw err;
  }

  realtime.emitToGroup(String(groupId), 'itinerary:updated', { groupId: String(groupId) });
  try {
    await messageService.postSystem(groupId, chatLineOf(memberName(group, user._id), usable));
  } catch (err) {
    console.error('[itinerary-voice] chat line not posted:', err.message);
  }

  return {
    days: await ItineraryDay.find({ group: groupId }).populate([{ path: 'createdBy', select: 'name avatar' }]).sort({ dayNumber: 1 }),
    applied: usable.length,
    creditsUsed: charged ? Math.abs(charged.amount) : 0,
    undoUntil: undoUntil.toISOString(),
  };
};

// ---- undo --------------------------------------------------------------------------------

/**
 * POST /groups/:groupId/itinerary/undo/:draftId: every day a Tell Daizo change
 * touched goes back exactly as it was. Within 24 hours, once. The member who
 * applied it or any group admin. Resolves to { days }.
 */
const undo = async (userId, groupId, draftId) => {
  const group = await groupService.getGroupForMember(groupId, userId);
  const row = await ItineraryUndo.findOne({ group: groupId, draftId, expiresAt: { $gt: new Date() } }).lean();
  if (!row) {
    throw new ApiError(404, 'This change can no longer be undone.', { code: 'UNDO_EXPIRED' });
  }
  if (!isGroupAdmin(group, userId) && String(row.user) !== String(userId)) throw adminOnly();
  // Claimed first, so two taps undo once.
  const claimed = await ItineraryUndo.deleteOne({ _id: row._id });
  if (!claimed.deletedCount) throw new ApiError(404, 'This change can no longer be undone.', { code: 'UNDO_EXPIRED' });

  // A whole-day change: every day, the day count and the dates as they were.
  if (row.full) await dayPlans.undo(groupId, row);
  for (const snap of row.full ? [] : row.days) {
    // eslint-disable-next-line no-await-in-loop
    const result = await ItineraryDay.updateOne(
      { _id: snap._id, group: groupId },
      { $set: { activities: snap.activities, title: snap.title, date: snap.date ?? null } }
    );
    if (!result.matchedCount) {
      // The day was deleted since: made again as it was, when its number is free.
      // eslint-disable-next-line no-await-in-loop
      await ItineraryDay.create({ ...snap, group: groupId, createdBy: userId }).catch(() => {});
    }
  }

  realtime.emitToGroup(String(groupId), 'itinerary:updated', { groupId: String(groupId) });
  try {
    await messageService.postSystem(groupId, `${memberName(group, userId)} undid an itinerary change`);
  } catch (err) {
    console.error('[itinerary-voice] chat line not posted:', err.message);
  }
  return {
    days: await ItineraryDay.find({ group: groupId }).populate([{ path: 'createdBy', select: 'name avatar' }]).sort({ dayNumber: 1 }),
  };
};

module.exports = {
  outside,
  ask,
  commit,
  undo,
  assertMayAsk,
  looksLikeItinerary,
  // For tests.
  readChanges,
  opsFor,
  shiftsFor,
  describe,
  chatLineOf,
  to24,
  to12,
  isoAt,
  shortAddress,
  iconFor,
  loadTrip,
  NO_DAYS_REPLY,
};
