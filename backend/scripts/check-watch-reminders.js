/**
 * Read-only: what happened to Tell Daizo reminders in a time window (Rishi's
 * server brief, 12 Dec 2026, item 4: the Watch reminder from the night of
 * 11 Dec). Changes nothing.
 *
 * For each Tell Daizo command it prints when it came in (India time), from
 * the phone or the Watch, what it understood and whether it worked. For each
 * reminder made by voice in the window: when it was made, the time it was
 * saved for, whether the backup push at that time has gone out (fired), and
 * how many of the phones it rings on confirmed the alarm (armed). A phone
 * that never confirmed most likely never got the silent "reminder-sync" push.
 *
 * On the server:  docker compose exec api node scripts/check-watch-reminders.js [from] [to]
 * from / to: ISO times, default 2:00 to 6:00 AM India time on 11 Dec 2026.
 */
require('dotenv').config();
const mongoose = require('mongoose');
const env = require('../src/config/env');
const AssistantLog = require('../src/models/AssistantLog');
const Reminder = require('../src/models/Reminder');
require('../src/models/User');
require('../src/models/Group');
const { audienceOf } = require('../src/services/reminder.service');

const from = new Date(process.argv[2] || '2026-12-11T02:00:00+05:30');
const to = new Date(process.argv[3] || '2026-12-11T06:00:00+05:30');

const ist = (date) =>
  date
    ? new Date(date).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
        second: '2-digit',
      })
    : '-';

const main = async () => {
  await mongoose.connect(env.mongoUri);
  console.log(`Window: ${ist(from)} to ${ist(to)} (India time)\n`);

  const logs = await AssistantLog.find({ createdAt: { $gte: from, $lte: to } })
    .sort({ createdAt: 1 })
    .populate('user', 'name')
    .lean();
  console.log(`TELL DAIZO COMMANDS (${logs.length})`);
  for (const row of logs) {
    console.log(
      [
        ist(row.createdAt).padEnd(26),
        (row.via ?? '-').padEnd(5),
        (row.user?.name ?? '?').padEnd(18),
        (row.kinds.join(',') || '-').padEnd(16),
        row.ok ? 'ok' : `failed${row.error ? ` (${row.error})` : ''}`,
        row.ms ? `${row.ms} ms` : '',
      ].join('  ')
    );
  }

  const reminders = await Reminder.find({ createdAt: { $gte: from, $lte: to }, via: { $ne: null } })
    .sort({ createdAt: 1 })
    .populate('createdBy', 'name')
    .populate('group', 'name members mutedBy admin createdBy')
    .lean();
  console.log(`\nREMINDERS MADE BY VOICE (${reminders.length})`);
  for (const r of reminders) {
    const people = audienceOf(r);
    const armed = new Set((r.armedBy ?? []).map(String));
    console.log(`- "${r.title}" by ${r.createdBy?.name ?? '?'} from the ${r.via}${r.group ? ` in ${r.group.name}` : ' (Just me)'}`);
    console.log(`    made:        ${ist(r.createdAt)}`);
    console.log(`    saved for:   ${ist(r.remindAt)}${r.remindAt - r.createdAt > 20 * 3600 * 1000 ? '   <-- a day or more after it was made' : ''}`);
    console.log(`    backup push: ${r.firedAt ? `went out ${ist(r.firedAt)}` : r.remindAt > new Date() ? 'not yet (time still ahead)' : 'never'}`);
    console.log(`    armed:       ${people.filter((id) => armed.has(String(id))).length} of ${people.length} people it is for confirmed the alarm on their phone`);
  }
  await mongoose.disconnect();
};

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
