/**
 * Copies the Daizo promo demo groups (promo-2026-12-data.json.gz, made by
 * export.js) into the database the server uses, or takes them out again.
 *
 * Runs on the server inside the API container, which already has the live
 * MONGODB_URI. With the two files in /opt/daizo-promo:
 *
 *   cd /opt/splitx
 *   docker compose run --rm --no-deps -u root -v /opt/daizo-promo:/promo -v /opt/daizo-backups:/backups api node /promo/live-import.js
 *
 *   (no flag)          dry run: checks everything, changes nothing
 *   --apply            backs the database up into /backups, then adds the groups
 *   --remove           dry run of taking them out again
 *   --remove --apply   backs up, then deletes the demo groups and everything in them
 *
 * Adding only inserts new records: nothing that exists is changed. It sends
 * nothing to anyone (no push, email, notification or socket message): it
 * writes straight to the database. It stops before writing anything if the
 * three accounts are not in this database under the same ids, or if the
 * groups are already there. A reminder due within 2 hours is left out, with
 * its chat card, so the server never rings one straight away.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// The API image keeps its packages in /app; APP_DIR for a run elsewhere.
const APP = process.env.APP_DIR || '/app';
const need = (name) => require(require.resolve(name, { paths: [APP, process.cwd(), __dirname] }));
const { MongoClient, ObjectId } = need('mongodb');
const { EJSON } = need('bson');

const APPLY = process.argv.includes('--apply');
const REMOVE = process.argv.includes('--remove');
const TAG = 'promo-2026-12';
const DATA = path.join(__dirname, `${TAG}-data.json.gz`);
const BACKUPS = process.env.BACKUP_DIR || '/backups';
const SOON_MS = 2 * 60 * 60 * 1000;

// Insert order: the group first, the chat last.
const ORDER = ['groups', 'itinerarydays', 'expenses', 'payments', 'tasks', 'reminders', 'messages'];
// Also cleared on removal: whatever people add inside a demo group while filming.
const ALSO_BY_GROUP = ['notifications', 'photos', 'faces', 'stays', 'attractions', 'pendinginvites', 'itineraryjobs'];

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

// The whole database, one JSON line per record, before anything is written.
const backup = async (db, label) => {
  const dir = path.join(BACKUPS, `${stamp()}-${label}`);
  fs.mkdirSync(dir, { recursive: true });
  const info = { database: db.databaseName, startedAt: new Date().toISOString(), counts: {} };
  const indexes = {};
  const cols = await db.listCollections({ type: 'collection' }, { nameOnly: true }).toArray();
  for (const { name } of cols) {
    if (name.startsWith('system.')) continue;
    const out = fs.createWriteStream(path.join(dir, `${name}.jsonl`));
    let n = 0;
    for await (const doc of db.collection(name).find({})) {
      if (!out.write(`${EJSON.stringify(doc, { relaxed: false })}\n`)) await new Promise((r) => out.once('drain', r));
      n += 1;
    }
    await new Promise((r) => out.end(r));
    info.counts[name] = n;
    indexes[name] = await db.collection(name).indexes();
  }
  info.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(dir, 'indexes.json'), JSON.stringify(indexes, null, 2));
  fs.writeFileSync(path.join(dir, 'info.json'), JSON.stringify(info, null, 2));
  console.log(`Backup: ${dir} (${Object.keys(info.counts).length} collections)`);
  return dir;
};

(async () => {
  console.log(`${APPLY ? 'REAL RUN' : 'DRY RUN (nothing is changed)'}: ${REMOVE ? 'remove' : 'add'} the demo groups, ${new Date().toISOString()}`);
  const data = EJSON.parse(zlib.gunzipSync(fs.readFileSync(DATA)).toString('utf8'), { relaxed: false });
  if (data.tag !== TAG) throw new Error(`The data file is for "${data.tag}", not "${TAG}"`);

  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set (run it inside the api container)');
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db();
  const host = (uri.match(/@([^/?]+)/) || uri.match(/\/\/([^/?]+)/) || [])[1];
  console.log(`Database: "${db.databaseName}" on ${host}`);

  try {
    // Same people, same ids: every record points at the three accounts by id.
    const wrong = [];
    for (const [key, u] of Object.entries(data.users)) {
      const found = await db.collection('users').findOne({ _id: new ObjectId(u.id) }, { projection: { email: 1 } });
      if (!found) wrong.push(`${u.name} (${u.email}): no account with id ${u.id}`);
      else if (String(found.email).toLowerCase() !== String(u.email).toLowerCase()) wrong.push(`${key}: id ${u.id} belongs to ${found.email}, not ${u.email}`);
    }
    if (wrong.length) throw new Error(`The accounts do not match this database; nothing was changed:\n  - ${wrong.join('\n  - ')}`);
    console.log(`Accounts: ${Object.values(data.users).map((u) => `${u.name} <${u.email}>`).join(', ')} found with the same ids.`);

    const fileGroupIds = data.collections.groups.map((g) => g._id);
    const tagged = await db.collection('groups').find({ seedTag: TAG }).project({ _id: 1, name: 1 }).toArray();

    if (!REMOVE) {
      if (tagged.length) {
        throw new Error(`${tagged.length} demo groups are already in this database (e.g. "${tagged[0].name}"); nothing was changed. Use --remove first to redo them.`);
      }
      // Leave out any reminder that would ring within 2 hours, and its chat card.
      const cutoff = new Date(Date.now() + SOON_MS);
      const late = data.collections.reminders.filter((r) => r.remindAt < cutoff);
      const lateIds = new Set(late.map((r) => String(r._id)));
      const plan = {};
      for (const name of ORDER) {
        let docs = data.collections[name];
        if (name === 'reminders') docs = docs.filter((r) => !lateIds.has(String(r._id)));
        if (name === 'messages') docs = docs.filter((m) => !(m.reminder && lateIds.has(String(m.reminder))));
        plan[name] = docs;
      }
      if (late.length) {
        console.log(`Left out ${late.length} reminder(s) due before ${cutoff.toISOString()}: ${late.map((r) => `"${r.title}" ${r.remindAt.toISOString()}`).join(', ')}`);
      }

      // Nothing may clash with what is there.
      const clashes = [];
      for (const name of ORDER) {
        const n = await db.collection(name).countDocuments({ _id: { $in: plan[name].map((d) => d._id) } });
        if (n) clashes.push(`${name}: ${n} with the same id`);
      }
      const codes = await db.collection('groups').countDocuments({ inviteCode: { $in: plan.groups.map((g) => g.inviteCode) } });
      if (codes) clashes.push(`groups: ${codes} invite codes already used`);
      if (clashes.length) throw new Error(`Would clash, nothing was changed:\n  - ${clashes.join('\n  - ')}`);

      console.log('\nWill add:');
      for (const name of ORDER) console.log(`  ${name.padEnd(14)} ${plan[name].length}`);
      console.log(`Groups: ${plan.groups.map((g) => `${g.name} (${g.groupType})`).join('; ')}`);

      if (!APPLY) {
        console.log('\nDry run only. Run again with --apply to add them.');
        return;
      }
      await backup(db, 'before-promo-import');
      const added = {};
      try {
        for (const name of ORDER) {
          if (!plan[name].length) continue;
          const res = await db.collection(name).insertMany(plan[name], { ordered: true });
          added[name] = res.insertedCount;
          console.log(`  added ${res.insertedCount} ${name}`);
        }
      } catch (err) {
        console.error(`\nStopped part way (${JSON.stringify(added)} added). Run with --remove --apply to take the partial copy out.`);
        throw err;
      }
      // Check: everything is there.
      const gids = plan.groups.map((g) => g._id);
      const short = [];
      for (const name of ORDER) {
        const n = name === 'groups'
          ? await db.collection(name).countDocuments({ _id: { $in: gids } })
          : await db.collection(name).countDocuments({ group: { $in: gids } });
        if (n !== plan[name].length) short.push(`${name}: ${n} of ${plan[name].length}`);
      }
      console.log(short.length ? `Check failed: ${short.join(', ')}` : '\nCheck: all of it is in. Pull down on the Groups list in the app to see it.');
      return;
    }

    // --remove: the groups in the file that carry the tag, and everything in them.
    const taggedIds = new Set(tagged.map((g) => String(g._id)));
    const targets = fileGroupIds.filter((id) => taggedIds.has(String(id)));
    const skipped = fileGroupIds.length - targets.length;
    for (const g of tagged) {
      if (!fileGroupIds.some((id) => String(id) === String(g._id))) console.log(`  "${g.name}" is tagged but not in the data file: left alone`);
    }
    if (!targets.length) {
      console.log('No demo groups in this database. Nothing to remove.');
      return;
    }
    const fileIds = Object.fromEntries(ORDER.map((name) => [name, new Set(data.collections[name].map((d) => String(d._id)))]));
    const counts = {};
    const later = {};
    for (const name of [...ORDER.slice(1), ...ALSO_BY_GROUP]) {
      const ids = await db.collection(name).find({ group: { $in: targets } }).project({ _id: 1 }).toArray();
      counts[name] = ids.length;
      const extra = ids.filter((d) => !fileIds[name]?.has(String(d._id))).length;
      if (extra && ORDER.includes(name)) later[name] = extra;
    }
    const expenseIds = (await db.collection('expenses').find({ group: { $in: targets } }).project({ _id: 1 }).toArray()).map((e) => e._id);
    for (const name of ['spendingshares', 'spendingoverrides']) {
      counts[name] = await db.collection(name).countDocuments({ expense: { $in: expenseIds } });
    }
    counts.groups = targets.length;
    console.log(`\nWill delete (${skipped ? `${skipped} file groups are gone already; ` : ''}${targets.length} groups):`);
    for (const [name, n] of Object.entries(counts)) if (n) console.log(`  ${name.padEnd(17)} ${n}`);
    if (Object.keys(later).length) console.log('Of these, added inside the demo groups after the import:', later);
    if (counts.photos) console.log(`Note: ${counts.photos} photo records go, but their files stay in storage.`);

    if (!APPLY) {
      console.log('\nDry run only. Run again with --remove --apply to delete.');
      return;
    }
    await backup(db, 'before-promo-remove');
    for (const name of [...ALSO_BY_GROUP, ...ORDER.slice(1).reverse()]) {
      const res = await db.collection(name).deleteMany({ group: { $in: targets } });
      if (res.deletedCount) console.log(`  deleted ${res.deletedCount} ${name}`);
    }
    for (const name of ['spendingshares', 'spendingoverrides']) {
      const res = await db.collection(name).deleteMany({ expense: { $in: expenseIds } });
      if (res.deletedCount) console.log(`  deleted ${res.deletedCount} ${name}`);
    }
    const res = await db.collection('groups').deleteMany({ _id: { $in: targets }, seedTag: TAG });
    console.log(`  deleted ${res.deletedCount} groups`);
    let left = await db.collection('groups').countDocuments({ _id: { $in: targets } });
    for (const name of [...ORDER.slice(1), ...ALSO_BY_GROUP]) left += await db.collection(name).countDocuments({ group: { $in: targets } });
    console.log(left ? `Check: ${left} records are still there.` : '\nCheck: nothing of the demo groups is left.');
  } finally {
    await client.close();
  }
})().catch((err) => {
  console.error(`\n${err.message ?? err}`);
  process.exit(1);
});
