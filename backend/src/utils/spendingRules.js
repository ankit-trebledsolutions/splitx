/**
 * The rules of "My spending" that need no database: which categories exist,
 * how a group expense's category lands in someone's spending, where a month
 * starts and ends in somebody's time zone, and when a monthly repeat is next
 * due. Kept apart so they can be tested on their own.
 */
const { DEFAULT_TZ } = require('./taskRules');

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The categories the app shows (spec 3.2). Stored as free strings, so a new
 * one needs no server release: anything shaped like a key is accepted, and
 * what the app does not know shows as Other.
 */
const CATEGORIES = [
  'food',
  'shopping',
  'travel',
  'stay',
  'fun',
  'utilities',
  'health',
  'education',
  'rent',
  'general',
  'other',
];
const CATEGORY_KEY = /^[a-z][a-z0-9_]{0,29}$/;

/**
 * Where a stored category is counted in My spending. Group expenses from
 * before this module can carry the older keys; "rent" goes under "Rent and
 * bills" so the app has one row for both (the spec allows either).
 */
const SPENDING_CATEGORY = {
  transport: 'travel',
  housing: 'utilities',
  entertainment: 'fun',
  rent: 'utilities',
};
const spendingCategory = (category) => {
  const key = typeof category === 'string' && category ? category : 'general';
  return SPENDING_CATEGORY[key] ?? key;
};

const PAID_WITH = ['upi', 'card', 'cash', 'other'];

// One formatter per time zone, made once: building an Intl.DateTimeFormat
// costs about 45 µs, using one about 3 (load test 2026-12). Only zones that
// work are kept, and at most a few hundred of them (the zone comes from the
// app, so odd spellings must not grow this without end).
const clocks = new Map();
const clockFor = (tz) => {
  let clock = clocks.get(tz);
  if (!clock) {
    try {
      clock = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      });
    } catch {
      return null;
    }
    if (clocks.size >= 500) clocks.clear();
    clocks.set(tz, clock);
  }
  return clock;
};

const validTimeZone = (tz) => typeof tz === 'string' && Boolean(tz) && clockFor(tz) !== null;
const zoneOf = (tz) => (validTimeZone(tz) ? tz : DEFAULT_TZ);

// The wall-clock time in `tz` at `date`, read as if it were UTC.
const wallClock = (date, tz) => {
  const clock = clockFor(tz);
  if (!clock) throw new RangeError(`Invalid time zone specified: ${tz}`);
  const parts = clock.formatToParts(date);
  const get = (type) => Number(parts.find((part) => part.type === type).value);
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
};

// The moment a wall-clock time (given as if UTC) happens in `tz`.
const instantOf = (wallMs, tz) => {
  let guess = wallMs;
  for (let i = 0; i < 2; i += 1) guess = wallMs - (wallClock(new Date(guess), tz) - guess);
  return new Date(guess);
};

const MONTH_KEY = /^(\d{4})-(0[1-9]|1[0-2])$/;
const pad = (n) => String(n).padStart(2, '0');
const monthKeyOf = (year, monthIndex) => {
  const d = new Date(Date.UTC(year, monthIndex, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
};

// "2026-12" for the month `date` falls in, where the person is.
const monthOf = (date, tz) => {
  const wall = new Date(wallClock(new Date(date), zoneOf(tz)));
  return monthKeyOf(wall.getUTCFullYear(), wall.getUTCMonth());
};

// "2026-11" for "2026-12" and -1; "2027-01" for +1.
const shiftMonth = (month, by) => {
  const [, y, m] = MONTH_KEY.exec(month);
  return monthKeyOf(Number(y), Number(m) - 1 + by);
};

/**
 * Where a month starts and ends for someone in `tz`: [start, end). A missing
 * or malformed month is the current one there.
 */
const monthBounds = (month, tz, now = new Date()) => {
  const zone = zoneOf(tz);
  const key = MONTH_KEY.test(month ?? '') ? month : monthOf(now, zone);
  const [, y, m] = MONTH_KEY.exec(key);
  const start = instantOf(Date.UTC(Number(y), Number(m) - 1, 1), zone);
  const end = instantOf(Date.UTC(Number(y), Number(m), 1), zone);
  return { month: key, tz: zone, start, end };
};

// How many days are left in the month after today, where the person is.
const daysLeftInMonth = (tz, now = new Date()) => {
  const zone = zoneOf(tz);
  const wall = new Date(wallClock(now, zone));
  const lastDay = new Date(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth() + 1, 0)).getUTCDate();
  return lastDay - wall.getUTCDate();
};

const lastDayOf = (year, monthIndex) => new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();

/**
 * When a "repeat every month" copy is next made: on `dayOfMonth` (or the last
 * day of a shorter month) at 00:05 where the owner is, the first such moment
 * after `after`.
 */
const nextMonthlyRun = (dayOfMonth, tz, after = new Date()) => {
  const zone = zoneOf(tz);
  const wall = new Date(wallClock(after, zone));
  for (let add = 0; add < 3; add += 1) {
    const year = wall.getUTCFullYear();
    const monthIndex = wall.getUTCMonth() + add;
    const y = new Date(Date.UTC(year, monthIndex, 1)).getUTCFullYear();
    const mi = new Date(Date.UTC(year, monthIndex, 1)).getUTCMonth();
    const day = Math.min(dayOfMonth, lastDayOf(y, mi));
    const at = instantOf(Date.UTC(y, mi, day, 0, 5), zone);
    if (at.getTime() > after.getTime()) return at;
  }
  return null;
};

// Midday of a day where the person is: what a copy's `date` is set to.
const middayOf = (instant, tz) => {
  const zone = zoneOf(tz);
  const wall = wallClock(instant, zone);
  return instantOf(wall - (wall % DAY_MS) + 12 * 60 * 60 * 1000, zone);
};

/**
 * The same wall-clock time `count` days, weeks or months on, where the person
 * is. A month on from the 31st is the last day of a shorter month.
 */
const addPeriod = (date, period, tz, count = 1) => {
  const zone = zoneOf(tz);
  // The wall clock is read to the second; the milliseconds come back after.
  const ms = new Date(date).getUTCMilliseconds();
  const wall = new Date(wallClock(new Date(date), zone));
  const back = (instant) => new Date(instant.getTime() + ms);
  if (period === 'daily') return back(instantOf(wall.getTime() + count * DAY_MS, zone));
  if (period === 'weekly') return back(instantOf(wall.getTime() + count * 7 * DAY_MS, zone));
  const y = wall.getUTCFullYear();
  const mi = wall.getUTCMonth() + count;
  const target = new Date(Date.UTC(y, mi, 1));
  const day = Math.min(wall.getUTCDate(), lastDayOf(target.getUTCFullYear(), target.getUTCMonth()));
  return back(
    instantOf(
      Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), day, wall.getUTCHours(), wall.getUTCMinutes(), wall.getUTCSeconds()),
      zone
    )
  );
};

// How much of a limit is used, in whole percent (1,150 of 1,000 is 115, not 114.99…).
const percentOf = (spent, limit) => Math.floor(Math.round((spent / limit) * 10000) / 100);

/**
 * The first turn of a repeat that is after `now`, counted from `from` and at
 * least one period on. A daily task ticked three days late comes back
 * tomorrow, not "two days ago".
 */
const nextTurn = (from, period, tz, now = new Date()) => {
  let count = 1;
  let next = addPeriod(from, period, tz, count);
  while (next.getTime() <= now.getTime() && count < 1000) {
    count += 1;
    next = addPeriod(from, period, tz, count);
  }
  return next;
};

const round2 = (n) => Math.round(n * 100) / 100;

// "₹3,900": Indian digit grouping, no paise unless there are some.
const rupees = (n) => {
  const value = round2(Number(n) || 0);
  const whole = Number.isInteger(value);
  return `₹${value.toLocaleString('en-IN', {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
};

const CATEGORY_LABEL = {
  food: 'Food',
  shopping: 'Shopping',
  travel: 'Travel',
  stay: 'Stay',
  fun: 'Fun',
  utilities: 'Rent and bills',
  health: 'Health',
  education: 'Education',
  rent: 'Rent',
  general: 'General',
  other: 'Other',
};
const categoryLabel = (key) => CATEGORY_LABEL[key] ?? 'Other';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const monthName = (month) => MONTH_NAMES[Number(MONTH_KEY.exec(month)?.[2] ?? 1) - 1];

module.exports = {
  CATEGORIES,
  CATEGORY_KEY,
  PAID_WITH,
  spendingCategory,
  categoryLabel,
  zoneOf,
  wallClock,
  instantOf,
  monthOf,
  shiftMonth,
  monthBounds,
  monthName,
  daysLeftInMonth,
  nextMonthlyRun,
  middayOf,
  addPeriod,
  nextTurn,
  round2,
  rupees,
  percentOf,
  MONTH_KEY,
};
