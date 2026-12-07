const User = require('../models/User');
const { normalizePhone } = require('../utils/phone');

/**
 * Two one-time changes for phone-number sign-in, run on every start-up by
 * server.js. Both check first and do nothing when already done, so running
 * them again costs one look at the index list and one small query.
 *
 * 1. The email index. Live databases have the old one, unique over every
 *    account, which counts all accounts without an email as the same value:
 *    only one phone-only account could ever exist. It is swapped for one that
 *    is unique among the accounts that have an email (models/User.js).
 *
 * 2. Profile phone numbers typed before numbers were stored as +<country
 *    code><number>: Indian mobiles get +91 (utils/phone.js). Numbers written
 *    with a + already, and ones that cannot be placed, are left as they are.
 *
 * Never stops the server: a failure is logged and the next start tries again.
 */

const EMAIL_INDEX = 'email_1';
const EMAIL_INDEX_SPEC = {
  unique: true,
  name: EMAIL_INDEX,
  partialFilterExpression: { email: { $type: 'string' } },
};

const fixEmailIndex = async (collection = User.collection) => {
  const indexes = await collection.indexes().catch((err) => {
    // A brand-new database has no collection yet, so no old index either.
    if (err.codeName === 'NamespaceNotFound' || err.code === 26) return [];
    throw err;
  });
  const current = indexes.find((index) => index.name === EMAIL_INDEX);
  if (current?.partialFilterExpression) return 'ok';
  if (current) await collection.dropIndex(EMAIL_INDEX);
  await collection.createIndex({ email: 1 }, EMAIL_INDEX_SPEC);
  return current ? 'replaced' : 'created';
};

// One number, one account. Mongoose builds this too when it starts; asking
// again is harmless and covers a server started with index building off.
const ensurePhoneIndex = (collection = User.collection) =>
  collection.createIndex(
    { verifiedPhone: 1 },
    { unique: true, partialFilterExpression: { verifiedPhone: { $type: 'string' } } }
  );

const normalizeStoredPhones = async () => {
  // Only numbers not yet in the stored form (a plus and digits, nothing else).
  // After the first run that is just the ones that can't be placed.
  const users = await User.find({ phone: { $type: 'string', $not: /^\+\d+$/ } })
    .select('_id phone')
    .lean();
  let changed = 0;
  for (const user of users) {
    const next = normalizePhone(user.phone);
    if (next && next !== user.phone) {
      // Straight to the database: the last ten digits (phoneKey) are the same.
      // eslint-disable-next-line no-await-in-loop
      await User.updateOne({ _id: user._id, phone: user.phone }, { $set: { phone: next } });
      changed += 1;
    }
  }
  return { looked: users.length, changed };
};

const run = async () => {
  try {
    const index = await fixEmailIndex();
    if (index !== 'ok') console.log(`[phone-login] email index ${index}: unique only among accounts with an email`);
    await ensurePhoneIndex();
  } catch (err) {
    console.error('[phone-login] could not update the email index, phone-only accounts may fail to save:', err.message);
  }
  try {
    const phones = await normalizeStoredPhones();
    if (phones.changed) console.log(`[phone-login] ${phones.changed} profile phone numbers now saved as +<country code><number>`);
  } catch (err) {
    console.error('[phone-login] could not update stored phone numbers:', err.message);
  }
};

module.exports = { run, fixEmailIndex, ensurePhoneIndex, normalizeStoredPhones, EMAIL_INDEX_SPEC };
