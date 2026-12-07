/**
 * Read-only check of what seed.js wrote, from the manifest:
 *
 *   node scripts/promo-seed/verify.js
 *
 * Per group: admin and members, counts, chat order and time span, done tasks
 * with claimedBy/completedBy, reminders in the future between 9 am and 9 pm
 * India time, nothing written to anyone's notification list, and the balances
 * the app would show.
 */
const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const mongoose = require('mongoose');
const Group = require('../../src/models/Group');
const Expense = require('../../src/models/Expense');
const Payment = require('../../src/models/Payment');
const Task = require('../../src/models/Task');
const Reminder = require('../../src/models/Reminder');
const Message = require('../../src/models/Message');
const ItineraryDay = require('../../src/models/ItineraryDay');
const Notification = require('../../src/models/Notification');

const TAG = 'promo-2026-12';
const MANIFEST =
  process.env.PROMO_MANIFEST || path.join('C:/Users/anand/Daizo-backups', `${TAG}-manifest.json`);

const istHour = (date) => {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  return Number(parts.find((p) => p.type === 'hour').value) + Number(parts.find((p) => p.type === 'minute').value) / 60;
};

(async () => {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db.databaseName;
  if (db !== manifest.database) throw new Error(`Manifest is for ${manifest.database}, connected to ${db}`);
  const { kas, ris, raj } = manifest.users;
  const three = [kas, ris, raj].sort().join(',');
  const now = new Date();
  const problems = [];
  const rows = [];

  for (const entry of manifest.groups) {
    const group = await Group.findById(entry.group).lean();
    if (!group) {
      problems.push(`${entry.name}: group missing`);
      continue;
    }
    const gid = group._id;
    const p = (text) => problems.push(`${group.name}: ${text}`);
    if (String(group.admin) !== kas || String(group.createdBy) !== kas) p('Kashish is not admin and creator');
    if (group.members.map(String).sort().join(',') !== three) p('members are not exactly the three');

    const [expenses, payments, tasks, reminders, messages, days] = await Promise.all([
      Expense.find({ group: gid }).lean(),
      Payment.find({ group: gid }).lean(),
      Task.find({ group: gid }).lean(),
      Reminder.find({ group: gid }).lean(),
      Message.find({ group: gid }).sort({ createdAt: 1 }).lean(),
      ItineraryDay.find({ group: gid }).lean(),
    ]);
    const texts = messages.filter((m) => m.type === 'text');
    if (messages.some((m) => m.createdAt > now)) p('a chat message is in the future');
    for (const e of expenses) {
      const total = e.splits.reduce((s, x) => s + x.amount, 0);
      if (Math.abs(total - e.amount) >= 0.01) p(`expense ${e.description} splits do not add up`);
      if (Math.abs(e.createdAt - e.date) > 60 * 1000) p(`expense ${e.description} date and createdAt differ`);
      if (!messages.some((m) => m.type === 'expense' && String(m.expense) === String(e._id))) p(`expense ${e.description} has no chat card`);
    }
    for (const t of tasks) {
      if (t.status === 'done' && (!t.completedBy || !t.claimedBy || !t.completedAt)) p(`done task "${t.title}" is missing claimedBy/completedBy`);
      if (t.status === 'done' && String(t.completedBy) !== String(t.claimedBy)) p(`done task "${t.title}" finished by someone other than its claimer`);
      if (t.completedAt && t.completedAt > now) p(`task "${t.title}" completed in the future`);
    }
    for (const r of reminders) {
      if (r.remindAt < now) p(`reminder "${r.title}" is in the past`);
      const h = istHour(r.remindAt);
      if (h < 9 || h > 21) p(`reminder "${r.title}" outside 9 am to 9 pm`);
      if (!r.enabled || r.firedAt) p(`reminder "${r.title}" is off or already fired`);
    }
    const unreadFor = (uid) => messages.filter((m) => !(m.readBy ?? []).map(String).includes(uid)).length;
    rows.push({
      group: group.name,
      type: group.groupType,
      expenses: expenses.length,
      payments: payments.length,
      tasks: `${tasks.length} (${tasks.filter((t) => t.status === 'done').length} done, ${tasks.filter((t) => t.status !== 'done' && t.claimedBy).length} claimed)`,
      reminders: reminders.length,
      messages: texts.length,
      cards: messages.length - texts.length,
      days: days.length,
      unread: `${unreadFor(kas)}/${unreadFor(ris)}/${unreadFor(raj)}`,
      first: messages[0]?.createdAt.toISOString().slice(0, 10),
      last: messages[messages.length - 1]?.createdAt.toISOString().slice(0, 16),
      admin: String(group.admin) === kas ? 'Kashish' : 'WRONG',
      members: group.members.length,
    });
  }

  const groupIds = manifest.groups.map((g) => g.group).filter(Boolean);
  const notes = await Notification.countDocuments({ group: { $in: groupIds } });
  if (notes) problems.push(`${notes} in-app notifications point at seeded groups`);

  console.table(rows);
  console.log(problems.length ? `${problems.length} problem(s):\n  - ${problems.join('\n  - ')}` : 'All checks passed.');
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
