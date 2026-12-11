require('../testkit/safeEnv');

/**
 * Tell Daizo reminder times after midnight (Rishi's server brief, 12 Dec 2026,
 * item 4). At 3:48 AM on Friday 11 Dec (India) "remind me in 1 minute" on the
 * Watch was saved for Saturday 3:49: the model wrote 03:49 and anything less
 * than 30 seconds ahead was moved on a day. Now:
 *
 *  - "in 1 minute", "after 2 hours": now plus the duration, no date logic;
 *  - today, tomorrow and weekdays: in the request's time zone;
 *  - a time moves on a day only when it is really in the past.
 *
 * Checked at 12:30 AM, 3:00 AM and 5:00 AM India time, when the UTC date is
 * still the day before. The model's part (turning words into inMinutes or a
 * local date) is OpenAI's; what is checked here is everything the server does
 * with its answer. No database, nothing leaves this machine.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);
const assistant = require('../src/services/assistant.service');

const ZONE = 'Asia/Kolkata';
// Friday 11 Dec 2026 in India; still Thursday 10 Dec in UTC.
const IST = (hhmmss) => new Date(`2026-12-11T${hhmmss}+05:30`);
const iso = (date) => date.toISOString();

test('the model is told the local date and weekday, not the UTC one', () => {
  assert.equal(assistant.localNow(ZONE, IST('00:30:00')), 'Friday, 2026-12-11 00:30');
  assert.equal(assistant.localNow(ZONE, IST('03:48:35')), 'Friday, 2026-12-11 03:48');
  assert.equal(assistant.localNow(ZONE, IST('05:00:00')), 'Friday, 2026-12-11 05:00');
});

test('Rishi’s Watch reminder: "in 1 minute" at 3:48:35 AM rings at 3:49:35 AM the same day', () => {
  const now = IST('03:48:35');
  assert.equal(iso(assistant.reminderTime('', ZONE, now, 1)), iso(IST('03:49:35')));
  // Even when the model writes it as a clock time instead, it stays on Friday.
  assert.equal(iso(assistant.reminderTime('2026-12-11 03:49', ZONE, now)), iso(IST('03:49:00')));
});

for (const clock of ['00:30:00', '03:00:00', '05:00:00']) {
  test(`at ${clock.slice(0, 5)} AM in India`, () => {
    const now = IST(clock);
    // "in 1 minute"
    assert.equal(iso(assistant.reminderTime('', ZONE, now, 1)), iso(new Date(now.getTime() + 60 * 1000)));
    // "after 2 hours"
    assert.equal(iso(assistant.reminderTime('', ZONE, now, 120)), iso(new Date(now.getTime() + 2 * 3600 * 1000)));
    // "at 4 AM": later tonight, or tomorrow once 4 AM has passed.
    const four = assistant.reminderTime('2026-12-11 04:00', ZONE, now);
    assert.equal(iso(four), clock < '04:00:00' ? iso(IST('04:00:00')) : '2026-12-11T22:30:00.000Z');
    // "tomorrow at 9" and "on Saturday at 10", as the model writes them.
    assert.equal(iso(assistant.reminderTime('2026-12-12 09:00', ZONE, now)), '2026-12-12T03:30:00.000Z');
    assert.equal(iso(assistant.reminderTime('2026-12-12 10:00', ZONE, now)), '2026-12-12T04:30:00.000Z');
    // No time said: 9 AM, which is still ahead today.
    assert.equal(iso(assistant.reminderTime('', ZONE, now)), iso(IST('09:00:00')));
  });
}

test('a time said in the minute just gone rings now, not tomorrow', () => {
  const now = IST('03:48:20');
  assert.equal(iso(assistant.reminderTime('2026-12-11 03:48', ZONE, now)), iso(IST('03:48:50')));
});

test('a time really in the past still moves to the next day', () => {
  const now = IST('10:00:00');
  assert.equal(iso(assistant.reminderTime('2026-12-11 09:00', ZONE, now)), '2026-12-12T03:30:00.000Z');
});

test('nonsense durations are ignored rather than trusted', () => {
  const now = IST('03:00:00');
  for (const bad of [0, -5, 'abc', 7 * 24 * 60 + 1]) {
    assert.equal(iso(assistant.reminderTime('2026-12-11 04:00', ZONE, now, bad)), iso(IST('04:00:00')), String(bad));
  }
});

test('a draft built from the model’s answer uses inMinutes for reminders and tasks', () => {
  const user = { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'Rishi' };
  const scope = { group: null, groups: new Map() };
  const now = IST('03:48:35');
  const ctx = { user, scope, zone: ZONE, openTasks: [], now };
  const raw = { kind: 'reminder', title: 'Test', when: '', inMinutes: 1, forIds: [], repeat: '' };
  const reminder = assistant.shapeDraft(raw, ctx);
  assert.equal(iso(reminder.remindAt), iso(IST('03:49:35')));
  const task = assistant.shapeDraft({ ...raw, kind: 'task', inMinutes: 30 }, ctx);
  assert.equal(iso(task.remindAt), iso(IST('04:18:35')));
});
