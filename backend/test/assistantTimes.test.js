require('../testkit/safeEnv');

/**
 * Tell Daizo reminder times after midnight (Rishi's server brief, 12 Dec 2026,
 * item 4). On the night of Friday 11 Dec (India) every reminder set between
 * 3 and 4 AM landed a day late:
 *  - "in 1 minute" at 3:48 AM: the model wrote 03:49, and anything less than
 *    30 seconds ahead was moved on a day;
 *  - three more (made at 3:17, 3:36 and 3:40 AM, for 3:50 and 9:00) were put on
 *    Saturday by the model itself.
 * Now:
 *  - "in 1 minute", "after 2 hours": now plus the duration, no date logic;
 *  - the model only reports the day as said (today, tomorrow, a weekday, a
 *    date) and the clock time; the date is worked out here, in the request's
 *    time zone;
 *  - before 5 AM "tomorrow" (kal) is the morning ahead: the same date;
 *  - a time moves on only when it is really in the past.
 *
 * Checked at 12:30 AM, 3:00 AM and 5:00 AM India time, when the UTC date is
 * still the day before, and in the day. What the model makes of the words is
 * OpenAI's part; what is checked here is everything the server does with its
 * answer. No database, nothing leaves this machine.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);
const assistant = require('../src/services/assistant.service');

const ZONE = 'Asia/Kolkata';
// Friday 11 Dec 2026 in India; still Thursday 10 Dec in UTC before 5:30 AM.
const IST = (hhmmss, date = '2026-12-11') => new Date(`${date}T${hhmmss}+05:30`);
const SAT = (hhmm) => IST(`${hhmm}:00`, '2026-12-12');
const SUN = (hhmm) => IST(`${hhmm}:00`, '2026-12-13');
const iso = (date) => date.toISOString();
const at = (day, time, now) => iso(assistant.reminderTime({ day, time }, ZONE, now));

test('the model is told the local date and weekday, not the UTC one', () => {
  assert.equal(assistant.localNow(ZONE, IST('00:30:00')), 'Friday, 2026-12-11 00:30');
  assert.equal(assistant.localNow(ZONE, IST('03:48:35')), 'Friday, 2026-12-11 03:48');
  assert.equal(assistant.localNow(ZONE, IST('05:00:00')), 'Friday, 2026-12-11 05:00');
});

test('the four reminders of the night of 11 Dec now land on Friday', () => {
  // "in 1 minute" on the Watch at 3:48:35 AM rings at 3:49:35 AM.
  assert.equal(iso(assistant.reminderTime({}, ZONE, IST('03:48:35'), 1)), iso(IST('03:49:35')));
  // Even written as a clock time instead, it stays on Friday.
  assert.equal(at('', '03:49', IST('03:48:35')), iso(IST('03:49:00')));
  // "Drink water", made at 3:17 AM for 3:50: today or tomorrow, it is Friday.
  assert.equal(at('', '03:50', IST('03:17:40')), iso(IST('03:50:00')));
  assert.equal(at('tomorrow', '03:50', IST('03:17:40')), iso(IST('03:50:00')));
  // The two made at 3:36 and 3:40 AM for 9 AM, "subah" or "kal subah".
  for (const made of ['03:36:55', '03:40:13']) {
    assert.equal(at('', '09:00', IST(made)), iso(IST('09:00:00')));
    assert.equal(at('tomorrow', '09:00', IST(made)), iso(IST('09:00:00')));
  }
});

for (const clock of ['00:30:00', '03:00:00', '05:00:00']) {
  test(`at ${clock.slice(0, 5)} AM in India`, () => {
    const now = IST(clock);
    const night = clock < '05:00:00';
    // "in 1 minute", "after 2 hours"
    assert.equal(iso(assistant.reminderTime({}, ZONE, now, 1)), iso(new Date(now.getTime() + 60 * 1000)));
    assert.equal(iso(assistant.reminderTime({}, ZONE, now, 120)), iso(new Date(now.getTime() + 2 * 3600 * 1000)));
    // "at 4 AM": later tonight, or Saturday once 4 AM has passed.
    assert.equal(at('', '04:00', now), clock < '04:00:00' ? iso(IST('04:00:00')) : iso(SAT('04:00')));
    // "tomorrow at 9": the morning ahead while it is night, the calendar day after from 5 AM.
    assert.equal(at('tomorrow', '09:00', now), night ? iso(IST('09:00:00')) : iso(SAT('09:00')));
    // "parso" (the day after tomorrow): one day later than that.
    assert.equal(at('day_after', '09:00', now), night ? iso(SAT('09:00')) : iso(SUN('09:00')));
    // "today at 6 PM" is Friday, night or not.
    assert.equal(at('today', '18:00', now), iso(IST('18:00:00')));
    // "on Saturday at 10": a weekday named is taken as it is.
    assert.equal(at('saturday', '10:00', now), iso(SAT('10:00')));
    // No time said: 9 AM, which is still ahead today.
    assert.equal(at('', '', now), iso(IST('09:00:00')));
  });
}

test('in the day, "tomorrow" is the calendar day after', () => {
  const now = IST('14:00:00');
  assert.equal(at('tomorrow', '09:00', now), iso(SAT('09:00')));
  assert.equal(at('kal', '09:00', now), iso(SAT('09:00')));
  assert.equal(at('', '09:00', now), iso(SAT('09:00')));
  assert.equal(at('', '18:00', now), iso(IST('18:00:00')));
});

test('"tomorrow" at night with a time already gone today is the calendar day after', () => {
  // At 3 AM, "kal raat 1 baje" (1 AM): 1 AM today has gone, so Saturday 1 AM.
  assert.equal(at('tomorrow', '01:00', IST('03:00:00')), iso(SAT('01:00')));
});

test('weekdays: today when still ahead, next week when gone; short and capital names work', () => {
  const now = IST('10:00:00'); // Friday
  assert.equal(at('friday', '11:00', now), iso(IST('11:00:00')));
  assert.equal(at('friday', '09:00', now), iso(IST('09:00:00', '2026-12-18')));
  assert.equal(at('Saturday', '10:00', now), iso(SAT('10:00')));
  assert.equal(at('mon', '10:00', now), iso(IST('10:00:00', '2026-12-14')));
  assert.equal(at('thursday', '10:00', now), iso(IST('10:00:00', '2026-12-17')));
});

test('a date named is used as it is, in the person\'s zone', () => {
  assert.equal(at('2026-12-25', '18:00', IST('03:00:00')), '2026-12-25T12:30:00.000Z');
  assert.equal(at('2026-12-25', '', IST('03:00:00')), '2026-12-25T03:30:00.000Z');
});

test('a time said in the minute just gone rings now, not tomorrow', () => {
  assert.equal(at('', '03:48', IST('03:48:20')), iso(IST('03:48:50')));
});

test('a time really in the past still moves to the next day', () => {
  assert.equal(at('', '09:00', IST('10:00:00')), iso(SAT('09:00')));
  assert.equal(at('today', '09:00', IST('10:00:00')), iso(SAT('09:00')));
});

test('words the server does not understand are not trusted', () => {
  const now = IST('03:00:00');
  // An unknown day is today; a bad time is no time (9 AM); a bad date is today.
  assert.equal(at('someday', '04:00', now), iso(IST('04:00:00')));
  assert.equal(at('', '25:99', now), iso(IST('09:00:00')));
  assert.equal(at('2026-02-30', '04:00', now), iso(IST('04:00:00')));
  for (const bad of [0, -5, 'abc', 7 * 24 * 60 + 1]) {
    assert.equal(iso(assistant.reminderTime({ time: '04:00' }, ZONE, now, bad)), iso(IST('04:00:00')), String(bad));
  }
});

test('a task: the same day and time, but no due time when no time was said', () => {
  const now = IST('03:00:00');
  assert.equal(iso(assistant.taskDue({ day: 'tomorrow', time: '17:00' }, ZONE, now)), iso(IST('17:00:00')));
  assert.equal(assistant.taskDue({ day: 'tomorrow', time: '' }, ZONE, now), null);
  assert.equal(iso(assistant.taskDue({}, ZONE, now, 30)), iso(IST('03:30:00')));
});

test('a draft built from the model’s answer uses inMinutes, or the day and time said', () => {
  const user = { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'Rishi' };
  const scope = { group: null, groups: new Map() };
  const now = IST('03:48:35');
  const ctx = { user, scope, zone: ZONE, openTasks: [], now };
  const raw = { kind: 'reminder', title: 'Test', day: '', time: '', inMinutes: 1, forIds: [], repeat: '' };
  assert.equal(iso(assistant.shapeDraft(raw, ctx).remindAt), iso(IST('03:49:35')));
  assert.equal(iso(assistant.shapeDraft({ ...raw, kind: 'task', inMinutes: 30 }, ctx).remindAt), iso(IST('04:18:35')));
  const morning = assistant.shapeDraft({ ...raw, inMinutes: 0, day: 'tomorrow', time: '09:00' }, ctx);
  assert.equal(iso(morning.remindAt), iso(IST('09:00:00')));
  assert.match(morning.summary, /^Test · Fri 9:00 AM$/);
});
