/**
 * The rules of the Tasks module that need no database: which lists stay out
 * of the chat, how a board column and "done" follow each other, who may take
 * a claim back, and where "today" starts and ends in somebody's time zone.
 */

const DEFAULT_LIST = 'todo';
const STAGES = ['todo', 'doing', 'done'];
const DEFAULT_TZ = 'Asia/Kolkata';
const DAY_MS = 24 * 60 * 60 * 1000;
// A timer nobody stopped (the phone died) stops being shown this long after
// it should have ended.
const TIMER_GRACE_MS = 5 * 60 * 1000;

/**
 * Lists that are ticked many times a day. A chat card and a notification for
 * every "Milk" would bury the conversation, so these change quietly: the list
 * itself updates on every phone, the chat says nothing.
 */
const QUIET_LISTS = new Set(['grocery', 'packing']);
const isQuietList = (list) => QUIET_LISTS.has(list ?? DEFAULT_LIST);

const sameId = (a, b) => String(a?._id ?? a) === String(b?._id ?? b);

/**
 * What a request asks the status to be, from `stage` and `status` together.
 * The board column wins when both are sent, since a column says more.
 * Undefined when the request leaves both alone.
 */
const wantedStatus = ({ stage, status }) => {
  if (stage !== undefined && stage !== null) return stage === 'done' ? 'done' : 'open';
  return status;
};

/**
 * The column a task belongs in once its status is `status`. A task that is
 * not on a board (stage null) stays off it.
 */
const stageFor = (task, payload, status) => {
  if (payload.stage !== undefined) return payload.stage;
  if (task.stage == null) return task.stage ?? null;
  if (status === 'done') return 'done';
  // Reopened from Done: back to the first column. Otherwise where it was.
  if (status === 'open' && task.stage === 'done') return 'todo';
  return task.stage;
};

// The column a new task starts in: work cards go on the board, the rest do not.
const firstStage = ({ list, stage }) => stage ?? (list === 'work' ? 'todo' : null);

/**
 * "I'll bring it". Anyone in the group may claim a free item, but only for
 * themselves, and nobody can take over an item that is already claimed.
 * Taking a claim back is for the claimer, whoever made the task, or an admin
 * (`isAdmin`; `adminId` is the older way of saying the same).
 * Returns why it is not allowed ('NOT_YOURS', 'NOT_SELF', 'TAKEN'), or null.
 */
const claimProblem = ({ task, wanted, userId, adminId, isAdmin = false }) => {
  if (wanted === null) {
    if (!task.claimedBy || sameId(task.claimedBy, userId)) return null;
    if (sameId(task.createdBy, userId) || isAdmin || (adminId && sameId(adminId, userId))) return null;
    return 'NOT_YOURS';
  }
  if (!sameId(wanted, userId)) return 'NOT_SELF';
  if (task.claimedBy && !sameId(task.claimedBy, userId)) return 'TAKEN';
  return null;
};

// Whether a timer is still worth showing to the group.
const timerRunning = (timer, now = new Date()) => {
  if (!timer?.startedAt || !timer.minutes) return false;
  const endsAt = new Date(timer.startedAt).getTime() + timer.minutes * 60 * 1000;
  return now.getTime() <= endsAt + TIMER_GRACE_MS;
};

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
  // Twice: the first pass can land on the wrong side of a clock change.
  for (let i = 0; i < 2; i += 1) guess = wallMs - (wallClock(new Date(guess), tz) - guess);
  return new Date(guess);
};

/**
 * Where today starts and ends for someone in `tz`. An unknown zone falls back
 * to India's rather than failing: a wrong zone shifts the list by hours, an
 * error would leave My Day empty.
 */
const dayBounds = (tz, now = new Date()) => {
  const zone = validTimeZone(tz) ? tz : DEFAULT_TZ;
  const wall = wallClock(now, zone);
  const midnight = wall - (wall % DAY_MS);
  return { tz: zone, start: instantOf(midnight, zone), end: instantOf(midnight + DAY_MS, zone) };
};

module.exports = {
  DEFAULT_LIST,
  STAGES,
  DEFAULT_TZ,
  isQuietList,
  wantedStatus,
  stageFor,
  firstStage,
  claimProblem,
  timerRunning,
  dayBounds,
  validTimeZone,
  wallClock,
  instantOf,
};
