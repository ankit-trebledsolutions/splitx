const Group = require('../models/Group');

/**
 * More than one admin per group (Dec 2026): every group made before it gets
 * `admins` = [its admin], or [its creator] for the oldest groups, which have
 * no `admin` either; `admin` is filled the same way. Run on every start-up by
 * server.js. Only groups with no `admins` yet are touched, so once done it
 * costs one small query.
 *
 * Until it has run, nothing is wrong: utils/groupAdmins reads an empty list
 * the same way. Never stops the server: a failure is logged and the next
 * start tries again.
 */
const fillAdmins = () =>
  // One update, in the database, so a group cannot change halfway through.
  Group.collection.updateMany(
    {
      $and: [
        { $or: [{ admins: { $exists: false } }, { admins: { $size: 0 } }] },
        { $or: [{ admin: { $ne: null } }, { createdBy: { $ne: null } }] },
      ],
    },
    [{ $set: { admin: { $ifNull: ['$admin', '$createdBy'] } } }, { $set: { admins: ['$admin'] } }]
  );

const run = async () => {
  try {
    const { modifiedCount } = await fillAdmins();
    if (modifiedCount) console.log(`[group-admins] ${modifiedCount} groups now list their admin in "admins"`);
  } catch (err) {
    console.error('[group-admins] could not fill in group admins (they still read correctly):', err.message);
  }
};

module.exports = { run, fillAdmins };
