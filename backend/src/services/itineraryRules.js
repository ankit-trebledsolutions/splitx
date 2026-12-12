/**
 * The checks every planned day must pass (smart planner brief, 12 Dec,
 * section 2), done in code after the model answers, and the fixes code can
 * make by itself. Pure: no database, no network. The planner gives each day
 * its travel times, sunset and opening hours first.
 *
 * A planned day here: { dayNumber, isoDate, weekday (0 = Sunday, or null),
 * sunset (minutes after midnight, or null), activities: [{ key, title, kind,
 * start (minutes, or null), durationMins, travelMins, untilSunset, named,
 * place ({ placeId, name, lat, lng, hours } or null), eventDate }] }.
 */

const MAX_STOPS = 6;
const MAX_SPREAD_KM = 30;
const STEP = 5;
const LAST_START = 23 * 60 + 55;
const DAY = 1440;
const WEEK = 7 * DAY;

const KINDS = [
  'breakfast',
  'lunch',
  'dinner',
  'cafe',
  'beach',
  'sunset',
  'sight',
  'activity',
  'adventure',
  'shopping',
  'nightlife',
  'club',
  'casino',
  'event',
  'spa',
  'rest',
  'checkin',
  'travel',
  'other',
];
const MEALS = new Set(['breakfast', 'lunch', 'dinner']);
// Not stops: they do not count towards the six.
const NOT_STOPS = new Set(['travel', 'checkin', 'rest']);
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Sensible times (brief): when each kind may start, in minutes after midnight.
const WINDOWS = {
  breakfast: { from: 8 * 60, to: 10 * 60, text: 'Breakfast should start between 8 and 10 AM' },
  lunch: { from: 12 * 60 + 30, to: 14 * 60 + 30, text: 'Lunch should start between 12:30 and 2:30 PM' },
  dinner: { from: 19 * 60 + 30, to: 22 * 60, text: 'Dinner should start between 7:30 and 10 PM' },
  club: { from: 22 * 60, to: LAST_START, text: 'Clubs should start after 10 PM' },
  casino: { from: 18 * 60, to: LAST_START, text: 'Casinos are for the evening or night (after 6 PM)' },
};

const pad = (n) => String(n).padStart(2, '0');
const hhmm = (minutes) => `${pad(Math.floor((minutes % DAY) / 60))}:${pad(minutes % 60)}`;
const clock = (minutes) => {
  const m = ((minutes % DAY) + DAY) % DAY;
  const h = Math.floor(m / 60);
  return `${((h + 11) % 12) + 1}:${pad(m % 60)} ${h >= 12 ? 'PM' : 'AM'}`;
};
const roundUp = (minutes) => Math.ceil(minutes / STEP) * STEP;
const endOf = (a) => a.start + (a.durationMins || 0);
const isStop = (a) => !NOT_STOPS.has(a.kind);
const hasPoint = (p) => p && typeof p.lat === 'number' && typeof p.lng === 'number';

const kmBetween = (a, b) => {
  const r = (d) => (d * Math.PI) / 180;
  const dLat = r(b.lat - a.lat);
  const dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
};

const byStart = (list) => [...list].sort((a, b) => (a.start ?? 99999) - (b.start ?? 99999));

// ---- Opening hours -------------------------------------------------------------------

/**
 * Google's regularOpeningHours.periods as [from, to) minutes of the week
 * (Sunday 00:00 = 0). A period with no close is open all the time.
 */
const weekIntervals = (periods) => {
  const out = [];
  for (const period of Array.isArray(periods) ? periods : []) {
    const open = period?.open;
    if (!open || !Number.isInteger(open.day)) continue;
    const from = open.day * DAY + (open.hour ?? 0) * 60 + (open.minute ?? 0);
    const close = period.close;
    if (!close || !Number.isInteger(close.day)) {
      out.push([0, WEEK * 2]);
      continue;
    }
    let to = close.day * DAY + (close.hour ?? 0) * 60 + (close.minute ?? 0);
    if (to <= from) to += WEEK;
    out.push([from, to]);
    // The same interval a week on, so a Sunday night that ends on Monday morning fits.
    out.push([from + WEEK, to + WEEK]);
  }
  return out;
};

/** Open for the whole of [start, end) on `weekday`? True when the hours are unknown. */
const isOpenFor = (hours, weekday, start, end) => {
  const intervals = weekIntervals(hours);
  if (!intervals.length || !Number.isInteger(weekday) || start === null) return true;
  const from = weekday * DAY + start;
  const to = weekday * DAY + Math.max(end, start + 1);
  return intervals.some(([a, b]) => a <= from && to <= b);
};

/** "11:00 AM to 11:00 PM" for `weekday`, or "closed", or null when unknown. */
const hoursText = (hours, weekday) => {
  const intervals = weekIntervals(hours).filter(([a]) => a < WEEK);
  if (!intervals.length || !Number.isInteger(weekday)) return null;
  const dayFrom = weekday * DAY;
  const today = intervals.filter(([a, b]) => a < dayFrom + DAY && b > dayFrom);
  if (!today.length) return 'closed';
  if (today.some(([a, b]) => a <= dayFrom && b >= dayFrom + DAY)) return 'open all day';
  return today.map(([a, b]) => `${clock(a)} to ${clock(b)}`).join(' and ');
};

// ---- Checks -------------------------------------------------------------------------

/**
 * Problems with one day, for the model to fix: [{ code, key, text }], where
 * `key` is the activity's key (null for the day). Assumes travelMins are set.
 */
const checkDay = (day) => {
  const problems = [];
  const label = `Day ${day.dayNumber}`;
  const acts = byStart(day.activities ?? []);
  const add = (code, key, text) => problems.push({ code, key, text: `${label}: ${text}` });

  const stops = acts.filter(isStop);
  if (stops.length > MAX_STOPS) add('TOO_MANY', null, `${stops.length} stops; plan ${MAX_STOPS} at most.`);

  for (const a of acts) if (a.start === null) add('NO_TIME', a.key, `${a.title} needs a start time.`);

  const timed = acts.filter((a) => a.start !== null);
  for (let i = 1; i < timed.length; i += 1) {
    const before = timed[i - 1];
    const after = timed[i];
    const ready = endOf(before) + (after.travelMins || 0);
    if (ready > after.start) {
      const drive = after.travelMins ? ` and the drive takes ${after.travelMins} min` : '';
      add('OVERLAP', after.key, `${after.title} starts at ${clock(after.start)}, but ${before.title} ends at ${clock(endOf(before))}${drive}.`);
    }
  }

  // One area a day: between two "travel" rows, every stop within 30 km of the others.
  let segment = [];
  const segments = [];
  for (const a of timed) {
    if (a.kind === 'travel') {
      if (segment.length) segments.push(segment);
      segment = [];
    } else if (hasPoint(a.place)) segment.push(a);
  }
  if (segment.length) segments.push(segment);
  for (const part of segments) {
    let worst = null;
    for (let i = 0; i < part.length; i += 1) {
      for (let j = i + 1; j < part.length; j += 1) {
        const km = kmBetween(part[i].place, part[j].place);
        if (km > MAX_SPREAD_KM && (!worst || km > worst.km)) worst = { km, a: part[i], b: part[j] };
      }
    }
    if (worst) {
      // Point at the one the member did not name, else the later one.
      const off = worst.b.named && !worst.a.named ? worst.a : worst.b;
      add('FAR', off.key, `${worst.a.title} and ${worst.b.title} are ${Math.round(worst.km)} km apart; keep one day in one area.`);
    }
  }

  for (const a of timed) {
    const window = WINDOWS[a.kind];
    if (window && (a.start < window.from || a.start > window.to)) add('TIME', a.key, `${window.text} (${a.title} is at ${clock(a.start)}).`);
    if (a.kind === 'beach' && !a.untilSunset) {
      const morning = a.start >= 6 * 60 && a.start <= 11 * 60;
      const sunsetEnd = day.sunset !== null && day.sunset !== undefined ? Math.abs(endOf(a) - day.sunset) <= 45 : endOf(a) >= 17 * 60 && endOf(a) <= 19 * 60 + 30;
      if (!morning && !sunsetEnd) add('TIME', a.key, `Beaches are for the morning or for sunset (${a.title} is at ${clock(a.start)}).`);
    }
    if ((a.untilSunset || a.kind === 'sunset') && day.sunset !== null && day.sunset !== undefined) {
      if (a.start >= day.sunset) add('SUNSET', a.key, `${a.title} starts after sunset (${clock(day.sunset)}).`);
      else if (a.untilSunset && Math.abs(endOf(a) - day.sunset) > 10) add('SUNSET', a.key, `${a.title} should end at sunset, ${clock(day.sunset)}.`);
    }
    if (a.place?.hours && !isOpenFor(a.place.hours, day.weekday, a.start, endOf(a))) {
      const open = hoursText(a.place.hours, day.weekday);
      const when = Number.isInteger(day.weekday) ? ` on ${WEEKDAYS[day.weekday]}` : '';
      add('CLOSED', a.key, `${a.title} is not open then${when} (${open === 'closed' ? 'closed that day' : `open ${open}`}).`);
    }
    if (a.eventDate && day.isoDate && a.eventDate !== day.isoDate) add('EVENT_DATE', a.key, `${a.title} is on ${a.eventDate}, not on this day.`);
  }
  return problems;
};

/**
 * Problems across the planned days: a place the member named that is not in
 * the plan, and a place that is in the trip twice. `named`: [{ id, name }];
 * `otherPlaceIds`: places on days this plan does not touch.
 */
const checkPlan = (days, { named = [], otherPlaceIds = new Map() } = {}) => {
  const problems = [];
  const used = new Set(days.flatMap((day) => day.activities.map((a) => a.namedId).filter(Boolean)));
  for (const n of named) {
    if (!used.has(n.id)) problems.push({ code: 'MISSING_NAMED', key: null, text: `The member asked for ${n.name}: put it in the plan.` });
  }
  const seen = new Map(otherPlaceIds);
  for (const day of days) {
    for (const a of day.activities) {
      const id = a.place?.placeId;
      if (!id) continue;
      if (seen.has(id)) {
        problems.push({ code: 'REPEAT', key: a.key, text: `Day ${day.dayNumber}: ${a.title} is already on day ${seen.get(id)}; pick something else.` });
      } else seen.set(id, day.dayNumber);
    }
  }
  return problems;
};

// ---- Fixes code can make --------------------------------------------------------------

/**
 * Makes a day pass what code can fix on its own, after the model has had its
 * chance: "until sunset" ends at sunset, nothing starts before the one before
 * it ends plus the drive (moved to the next 5 minutes), at most six stops, and
 * stops the member did not name are dropped when they are in another area or
 * closed. Returns { day, dropped: [titles] }. Pure.
 */
const fixDay = (day) => {
  const dropped = [];
  let acts = byStart(day.activities ?? []).map((a) => ({ ...a }));

  for (const a of acts) {
    if (a.untilSunset && day.sunset !== null && day.sunset !== undefined && a.start !== null && day.sunset - a.start >= 30) {
      a.durationMins = day.sunset - a.start;
    }
  }

  // Not open, or far from the rest, and not something the member asked for.
  const problems = checkDay({ ...day, activities: acts });
  const bad = new Set(problems.filter((p) => (p.code === 'CLOSED' || p.code === 'FAR' || p.code === 'EVENT_DATE') && p.key).map((p) => p.key));
  acts = acts.filter((a) => {
    if (bad.has(a.key) && !a.named) {
      dropped.push(a.title);
      return false;
    }
    return true;
  });

  // Six stops at most: drop from the end what the member did not name, meals last.
  let stops = acts.filter(isStop);
  while (stops.length > MAX_STOPS) {
    const victim = [...stops].reverse().find((a) => !a.named && !MEALS.has(a.kind)) ?? [...stops].reverse().find((a) => !a.named);
    if (!victim) break;
    acts = acts.filter((a) => a !== victim);
    dropped.push(victim.title);
    stops = acts.filter(isStop);
  }

  // No overlaps: each starts once the one before has ended and the drive is done.
  const timed = acts.filter((a) => a.start !== null);
  const kept = [];
  let lastEnd = null;
  for (const a of timed) {
    if (lastEnd !== null) {
      const ready = roundUp(lastEnd + (a.travelMins || 0));
      if (a.start < ready) {
        if (a.untilSunset && day.sunset) a.durationMins = Math.max(day.sunset - ready, 30);
        a.start = ready;
      }
    }
    if (a.start > LAST_START) {
      if (!a.named) {
        dropped.push(a.title);
        continue;
      }
      a.start = LAST_START;
    }
    kept.push(a);
    lastEnd = endOf(a);
  }
  const untimed = acts.filter((a) => a.start === null);
  return { day: { ...day, activities: [...kept, ...untimed] }, dropped };
};

module.exports = {
  KINDS,
  MEALS,
  MAX_STOPS,
  MAX_SPREAD_KM,
  WINDOWS,
  checkDay,
  checkPlan,
  fixDay,
  isOpenFor,
  hoursText,
  weekIntervals,
  kmBetween,
  clock,
  hhmm,
  roundUp,
};
