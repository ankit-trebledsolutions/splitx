/**
 * Removes the promo demo data written by seed.js, and nothing else.
 *
 *   node scripts/promo-seed/cleanup.js            dry run: lists what would go
 *   node scripts/promo-seed/cleanup.js --apply    deletes it
 *   ... --apply --no-push                         also skips the silent alarm refresh
 *
 * What counts as demo data: the groups in the manifest that also carry
 * seedTag "promo-2026-12" (a group missing either is left alone and
 * reported). Each goes through the server's own group deletion
 * (groupDeletion.service): its chat, expenses, settle-ups, tasks, reminders,
 * itinerary, gallery, stays, attractions and notifications. Anything people
 * added inside these demo groups later (while filming) goes with them, and is
 * listed separately in the dry run. Then the "My spending" rows that deletion
 * keeps for each member, and any category overrides, are removed for these
 * expenses too, so no demo money stays in anyone's spending.
 *
 * Quiet, like the seed: no pushes, emails, notifications or socket events.
 * The one exception, unless --no-push: the silent "read your reminders again"
 * push the server always sends when a group is deleted, so the three phones
 * drop the alarms of the demo reminders. Nothing is shown on the phones.
 */
const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const APPLY = process.argv.includes('--apply');
const NO_PUSH = process.argv.includes('--no-push');
const quiet = require('./quiet');

quiet.install({ refreshPhones: APPLY && !NO_PUSH });

const mongoose = require('mongoose');
const Group = require('../../src/models/Group');
const Expense = require('../../src/models/Expense');
const Payment = require('../../src/models/Payment');
const Task = require('../../src/models/Task');
const Reminder = require('../../src/models/Reminder');
const Message = require('../../src/models/Message');
const ItineraryDay = require('../../src/models/ItineraryDay');
const ItineraryJob = require('../../src/models/ItineraryJob');
const Photo = require('../../src/models/Photo');
const Face = require('../../src/models/Face');
const Attraction = require('../../src/models/Attraction');
const Stay = require('../../src/models/Stay');
const Notification = require('../../src/models/Notification');
const PendingInvite = require('../../src/models/PendingInvite');
const SpendingShare = require('../../src/models/SpendingShare');
const SpendingOverride = require('../../src/models/SpendingOverride');
const groupDeletion = require('../../src/services/groupDeletion.service');

const TAG = 'promo-2026-12';
const MANIFEST =
  process.env.PROMO_MANIFEST || path.join('C:/Users/anand/Daizo-backups', `${TAG}-manifest.json`);

// Collection in the manifest -> model, for "was this written by the seed?".
const SEEDED = {
  expenses: Expense,
  payments: Payment,
  tasks: Task,
  reminders: Reminder,
  messages: Message,
  itineraryDays: ItineraryDay,
};
const OTHERS = { ItineraryJob, Photo, Face, Attraction, Stay, Notification, PendingInvite };

(async () => {
  console.log(`${APPLY ? 'REAL RUN' : 'DRY RUN (nothing is deleted)'} — ${new Date().toISOString()}`);
  const manifest = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : null;
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db.databaseName;
  console.log(`Database: ${db}. Manifest: ${manifest ? MANIFEST : 'not found'}`);
  if (manifest && manifest.database !== db) throw new Error(`The manifest is for "${manifest.database}", not "${db}"`);

  const listed = new Map((manifest?.groups ?? []).filter((g) => g.group).map((g) => [g.group, g]));
  const tagged = await Group.collection.find({ seedTag: TAG }).project({ _id: 1, name: 1 }).toArray();
  const taggedIds = new Set(tagged.map((g) => String(g._id)));

  const targets = [];
  for (const [id, entry] of listed) {
    if (!taggedIds.has(id)) {
      const exists = await Group.exists({ _id: id });
      console.log(`  skip ${entry.name}: ${exists ? 'in the manifest but not tagged, left alone' : 'already gone'}`);
      continue;
    }
    targets.push(id);
  }
  for (const g of tagged) {
    if (!listed.has(String(g._id))) {
      // Tagged by a seed run whose manifest is missing: still demo data.
      console.log(`  ${g.name}: tagged but not in the manifest, included`);
      targets.push(String(g._id));
    }
  }
  if (!targets.length) {
    console.log('Nothing to remove.');
    await mongoose.disconnect();
    return;
  }

  const seededIds = Object.fromEntries(
    Object.keys(SEEDED).map((kind) => [kind, new Set((manifest?.groups ?? []).flatMap((g) => g[kind] ?? []))])
  );
  const totals = {};
  const extras = {};
  const expenseIds = [];
  for (const id of targets) {
    const group = await Group.findById(id).lean();
    const line = [`${group.name} (${group.groupType})`];
    for (const [kind, Model] of Object.entries(SEEDED)) {
      const docs = await Model.find({ group: id }).select('_id').lean();
      const later = docs.filter((d) => !seededIds[kind].has(String(d._id))).length;
      totals[kind] = (totals[kind] ?? 0) + docs.length;
      if (later) extras[kind] = (extras[kind] ?? 0) + later;
      line.push(`${kind} ${docs.length}${later ? ` (${later} added later)` : ''}`);
      if (kind === 'expenses') expenseIds.push(...docs.map((d) => d._id));
    }
    for (const [name, Model] of Object.entries(OTHERS)) {
      const n = await Model.countDocuments({ group: id });
      if (n) {
        totals[name] = (totals[name] ?? 0) + n;
        line.push(`${name} ${n}`);
      }
    }
    console.log(`  ${line.join(', ')}`);
  }
  const shares = await SpendingShare.countDocuments({ expense: { $in: expenseIds } });
  const overrides = await SpendingOverride.countDocuments({ expense: { $in: expenseIds } });
  console.log(`\n${targets.length} groups. Totals:`, totals);
  if (Object.keys(extras).length) console.log('Added inside the demo groups after seeding (also removed):', extras);
  console.log(`Spending rows: ${shares} kept shares, ${overrides} category overrides`);

  if (!APPLY) {
    console.log('\nDry run only. Run again with --apply to delete.');
    await mongoose.disconnect();
    return;
  }

  for (const id of targets) {
    const group = await Group.findById(id).lean();
    // As its admin, as the app does. Kashish unless it was handed over.
    const result = await groupDeletion.deleteGroup(id, group.admin ?? group.createdBy);
    await PendingInvite.deleteMany({ group: id });
    console.log(`  ✓ deleted ${result.name}${result.removedFiles ? ` (${result.removedFiles} stored files)` : ''}`);
  }
  // Deleting a group keeps each member's shares in "My spending"; demo money must not stay.
  const gone = await SpendingShare.deleteMany({ expense: { $in: expenseIds } });
  const goneOverrides = await SpendingOverride.deleteMany({ expense: { $in: expenseIds } });
  console.log(`  ✓ removed ${gone.deletedCount} spending rows and ${goneOverrides.deletedCount} overrides`);

  // Nothing of it may be left anywhere.
  const left = {};
  for (const Model of [Group, ...Object.values(SEEDED), ...Object.values(OTHERS)]) {
    const n =
      Model === Group
        ? await Group.countDocuments({ _id: { $in: targets } })
        : await Model.countDocuments({ group: { $in: targets } });
    if (n) left[Model.modelName] = n;
  }
  for (const [kind, Model] of Object.entries(SEEDED)) {
    const n = await Model.countDocuments({ _id: { $in: [...seededIds[kind]] } });
    if (n) left[`${kind} (by id)`] = n;
  }
  console.log(Object.keys(left).length ? `Still there: ${JSON.stringify(left)}` : 'Check: nothing of the demo data is left.');

  if (manifest) {
    const done = MANIFEST.replace(/\.json$/, `.cleaned-${new Date().toISOString().slice(0, 10)}.json`);
    fs.renameSync(MANIFEST, done);
    console.log(`Manifest moved to ${done}`);
  }
  console.log('Held back by quiet mode:', quiet.silenced);
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
