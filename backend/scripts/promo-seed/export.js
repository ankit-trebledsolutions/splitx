/**
 * Packs the promo demo data that seed.js wrote (in the database of
 * backend/.env) into one file, for live-import.js to copy into another
 * database: the one the live server uses, which this PC cannot reach.
 *
 *   node scripts/promo-seed/export.js
 *
 * Writes, outside the repo (PROMO_LIVE_DIR to change):
 *   C:/Users/anand/Daizo-backups/promo-live/promo-2026-12-data.json.gz
 *   C:/Users/anand/Daizo-backups/promo-live/live-import.js   (a copy)
 *
 * Read-only on the database. It takes exactly the groups in the manifest that
 * carry seedTag "promo-2026-12", and everything inside them, and stops if
 * anything else (photos, notifications, spending rows...) points at them.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const { MongoClient } = require('mongodb');
const { EJSON, ObjectId } = require('bson');

const TAG = 'promo-2026-12';
const MANIFEST =
  process.env.PROMO_MANIFEST || path.join('C:/Users/anand/Daizo-backups', `${TAG}-manifest.json`);
const OUT_DIR = process.env.PROMO_LIVE_DIR || 'C:/Users/anand/Daizo-backups/promo-live';
const DATA_FILE = `${TAG}-data.json.gz`;

// What the seed writes, keyed by the group. Order matters for the import.
const BY_GROUP = ['itinerarydays', 'expenses', 'payments', 'tasks', 'reminders', 'messages'];
// The manifest's name for each, to check nothing is missing or extra.
const MANIFEST_KEY = {
  itinerarydays: 'itineraryDays',
  expenses: 'expenses',
  payments: 'payments',
  tasks: 'tasks',
  reminders: 'reminders',
  messages: 'messages',
};
// Must hold nothing for these groups (the seed writes none of it).
const MUST_BE_EMPTY = ['notifications', 'photos', 'faces', 'stays', 'attractions', 'pendinginvites', 'itineraryjobs'];

(async () => {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  const db = client.db();
  if (db.databaseName !== manifest.database) {
    throw new Error(`The manifest is for "${manifest.database}", connected to "${db.databaseName}"`);
  }

  const groupIds = manifest.groups.map((g) => g.group).filter(Boolean);
  const groups = await db
    .collection('groups')
    .find({ _id: { $in: groupIds.map((id) => new ObjectId(id)) }, seedTag: TAG })
    .toArray();
  if (groups.length !== groupIds.length) {
    throw new Error(`Manifest lists ${groupIds.length} groups, ${groups.length} found with the tag`);
  }
  const gids = groups.map((g) => g._id);

  const collections = { groups };
  const problems = [];
  for (const name of BY_GROUP) {
    const docs = await db.collection(name).find({ group: { $in: gids } }).sort({ createdAt: 1, _id: 1 }).toArray();
    collections[name] = docs;
    const listed = new Set(manifest.groups.flatMap((g) => g[MANIFEST_KEY[name]] ?? []));
    const extra = docs.filter((d) => !listed.has(String(d._id))).length;
    const found = new Set(docs.map((d) => String(d._id)));
    const missing = [...listed].filter((id) => !found.has(id)).length;
    if (extra || missing) problems.push(`${name}: ${extra} not in the manifest, ${missing} in the manifest but gone`);
  }
  for (const name of MUST_BE_EMPTY) {
    const n = await db.collection(name).countDocuments({ group: { $in: gids } });
    if (n) problems.push(`${name}: ${n} point at the demo groups`);
  }
  const expenseIds = collections.expenses.map((e) => e._id);
  for (const name of ['spendingshares', 'spendingoverrides']) {
    const n = await db.collection(name).countDocuments({ expense: { $in: expenseIds } });
    if (n) problems.push(`${name}: ${n} rows for the demo expenses`);
  }
  if (problems.length) throw new Error(`Not exporting:\n  - ${problems.join('\n  - ')}`);

  // The three accounts, by id and email, so the import can check the live
  // database has the same people under the same ids.
  const users = {};
  for (const [key, id] of Object.entries(manifest.users)) {
    const u = await db.collection('users').findOne({ _id: new ObjectId(id) }, { projection: { email: 1, name: 1 } });
    if (!u) throw new Error(`User ${key} (${id}) not found`);
    users[key] = { id, email: u.email, name: u.name };
  }

  const data = {
    tag: TAG,
    exportedAt: new Date().toISOString(),
    sourceDatabase: db.databaseName,
    users,
    collections,
  };
  const json = EJSON.stringify(data, { relaxed: false });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const gz = zlib.gzipSync(Buffer.from(json, 'utf8'), { level: 9 });
  fs.writeFileSync(path.join(OUT_DIR, DATA_FILE), gz);
  fs.copyFileSync(path.join(__dirname, 'live-import.js'), path.join(OUT_DIR, 'live-import.js'));

  const reminders = collections.reminders.map((r) => r.remindAt).sort((a, b) => a - b);
  console.log(`From database "${db.databaseName}":`);
  for (const [name, docs] of Object.entries(collections)) console.log(`  ${name.padEnd(14)} ${docs.length}`);
  console.log(`Earliest reminder: ${reminders[0]?.toISOString()} (import must run at least 2 hours before it to keep it)`);
  console.log(`Wrote ${path.join(OUT_DIR, DATA_FILE)} (${(gz.length / 1024).toFixed(0)} KB, ${(json.length / 1024 / 1024).toFixed(1)} MB unpacked)`);
  console.log(`Copied live-import.js next to it.`);
  await client.close();
})().catch(async (err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
