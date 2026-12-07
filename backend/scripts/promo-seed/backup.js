/**
 * Full copy of the database in backend/.env, read-only, before the promo seed.
 *
 *   node scripts/promo-seed/backup.js [folder]
 *
 * Writes one file per collection (<name>.jsonl: one document per line in
 * MongoDB's canonical Extended JSON, so ObjectIds and dates keep their types)
 * plus indexes.json and info.json. The folder defaults to
 * C:\Users\anand\Daizo-backups\<date>-before-promo-seed, outside the repo.
 * mongoimport can load these files (--type json, one per collection).
 */
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { EJSON } = require('bson');

require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const stamp = new Date().toISOString().slice(0, 10);
const folder =
  process.argv[2] || path.join(process.env.PROMO_DIR || 'C:/Users/anand/Daizo-backups', `${stamp}-before-promo-seed`);

(async () => {
  if (path.resolve(folder).toLowerCase().startsWith(path.resolve(__dirname, '..', '..', '..').toLowerCase())) {
    throw new Error('Refusing to write the backup inside the repository');
  }
  fs.mkdirSync(folder, { recursive: true });
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  const collections = (await db.listCollections().toArray()).map((c) => c.name).sort();
  const counts = {};
  const indexes = {};
  for (const name of collections) {
    const file = fs.createWriteStream(path.join(folder, `${name}.jsonl`));
    let n = 0;
    // eslint-disable-next-line no-await-in-loop
    for await (const doc of db.collection(name).find({})) {
      file.write(`${EJSON.stringify(doc, { relaxed: false })}\n`);
      n += 1;
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => file.end(resolve));
    counts[name] = n;
    // eslint-disable-next-line no-await-in-loop
    indexes[name] = await db.collection(name).indexes();
  }
  fs.writeFileSync(path.join(folder, 'indexes.json'), JSON.stringify(indexes, null, 2));
  fs.writeFileSync(
    path.join(folder, 'info.json'),
    JSON.stringify({ database: db.databaseName, takenAt: new Date().toISOString(), counts }, null, 2)
  );
  console.log(`Backed up ${db.databaseName} (${collections.length} collections) to ${folder}`);
  console.log(counts);
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
