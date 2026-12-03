const Group = require('../models/Group');
const User = require('../models/User');
const PendingInvite = require('../models/PendingInvite');
const ApiError = require('../utils/ApiError');
const { ROLES } = require('../config/permissions');
const { phoneKey, emailKey } = require('../utils/contactKeys');
const groupService = require('./group.service');
const notificationService = require('./notification.service');

/**
 * Bringing people into a group without them typing a code:
 *
 *  - people already on the app are found by username, or by matching the
 *    phone's contacts, and added to the group directly (they get a push);
 *  - people who are not are invited by phone number or email, and the invite
 *    waits for them: when someone with that number or address signs up, the
 *    app asks for their pending invites and offers "Join".
 *
 * What another person may learn about an account here is its name, username
 * and picture: never its phone number or email. A contact match only confirms
 * a number or address the asker already had.
 */
const PUBLIC_FIELDS = 'name username avatar';
const SEARCH_LIMIT = 10;

const publicUser = (user) => ({
  _id: user._id,
  name: user.name,
  username: user.username ?? null,
  avatar: user.avatar ?? null,
});

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// App accounts that can be found: not suspended, and not the panel's staff.
const FINDABLE = { isActive: { $ne: false }, role: ROLES.USER };

// Accounts from before `phoneKey` existed get theirs the first time contacts
// are matched. Once per process; a handful of writes at most after the first.
let phoneKeysReady = null;
const ensurePhoneKeys = () => {
  if (!phoneKeysReady) {
    phoneKeysReady = (async () => {
      const users = await User.find({ phone: { $exists: true, $nin: [null, ''] }, phoneKey: { $exists: false } })
        .select('phone')
        .lean();
      const writes = users
        .map((user) => ({ _id: user._id, key: phoneKey(user.phone) }))
        .filter((entry) => entry.key)
        .map((entry) => ({ updateOne: { filter: { _id: entry._id }, update: { $set: { phoneKey: entry.key } } } }));
      if (writes.length) await User.bulkWrite(writes, { ordered: false });
    })().catch((err) => {
      phoneKeysReady = null;
      throw err;
    });
  }
  return phoneKeysReady;
};

/**
 * People whose username starts with what was typed (an "@" in front is
 * ignored). Usernames only: searching by name would let anyone list accounts.
 */
const searchUsers = async (userId, query) => {
  const text = String(query ?? '').trim().replace(/^@/, '').toLowerCase();
  if (text.length < 2) return [];
  const users = await User.find({
    ...FINDABLE,
    _id: { $ne: userId },
    username: { $regex: `^${escapeRegex(text)}` },
  })
    .select(PUBLIC_FIELDS)
    .sort({ username: 1 })
    .limit(SEARCH_LIMIT)
    .lean();
  return users.map(publicUser);
};

// The accounts behind some contact keys, as Maps from key to account.
const accountsFor = async ({ phoneKeys = [], emails = [] }, exceptUserId) => {
  const or = [];
  if (phoneKeys.length) {
    await ensurePhoneKeys();
    or.push({ phoneKey: { $in: phoneKeys } });
  }
  // An address only counts once its owner has proven it is theirs.
  if (emails.length) or.push({ email: { $in: emails }, emailVerified: { $ne: false } });
  const byPhone = new Map();
  const byEmail = new Map();
  if (!or.length) return { byPhone, byEmail };

  const users = await User.find({ ...FINDABLE, _id: { $ne: exceptUserId }, $or: or })
    .select(`${PUBLIC_FIELDS} phoneKey email emailVerified`)
    .lean();
  for (const user of users) {
    if (user.phoneKey && !byPhone.has(user.phoneKey)) byPhone.set(user.phoneKey, user);
    if (user.emailVerified !== false) byEmail.set(user.email, user);
  }
  return { byPhone, byEmail };
};

/**
 * Which of the phone's contacts are on the app. Takes the numbers and
 * addresses as the phone has them and answers, for each one that matched,
 * with the same string and the account's public face. Nothing is stored.
 */
const matchContacts = async (userId, { phones = [], emails = [] }) => {
  const phoneKeys = new Map(); // key -> the contact as sent
  for (const phone of phones) {
    const key = phoneKey(phone);
    if (key && !phoneKeys.has(key)) phoneKeys.set(key, phone);
  }
  const emailKeys = new Map();
  for (const email of emails) {
    const key = emailKey(email);
    if (key && !emailKeys.has(key)) emailKeys.set(key, email);
  }

  const { byPhone, byEmail } = await accountsFor(
    { phoneKeys: [...phoneKeys.keys()], emails: [...emailKeys.keys()] },
    userId
  );
  const matches = [];
  const seen = new Set();
  const add = (contact, user) => {
    if (seen.has(String(user._id))) return;
    seen.add(String(user._id));
    matches.push({ contact, user: publicUser(user) });
  };
  for (const [key, user] of byPhone) add(phoneKeys.get(key), user);
  for (const [key, user] of byEmail) add(emailKeys.get(key), user);
  return matches;
};

/**
 * A member adds someone who is already on the app straight to the group. The
 * person is told by push and finds the group in their list; leaving is theirs
 * to do. Resolves to the group.
 */
const addMember = async (groupId, actor, memberId) => {
  const group = await groupService.getGroupForMember(groupId, actor._id);
  const member = await User.findOne({ ...FINDABLE, _id: memberId }).select('name');
  if (!member) throw ApiError.notFound('That person is not on the app');
  const updated = await groupService.addMemberToGroup(group._id, member._id, { addedBy: actor });
  // Whatever invites were waiting for them in this group are settled.
  await PendingInvite.updateMany(
    { group: group._id, status: 'pending', _id: { $in: await pendingIdsFor(member._id, group._id) } },
    { $set: { status: 'accepted' } }
  );
  return updated;
};

// What recognises this account in a pending invite: its number, and its
// address once proven.
const keysOf = (user) => {
  const or = [];
  const key = user.phoneKey ?? phoneKey(user.phone);
  if (key) or.push({ phoneKey: key });
  if (user.email && user.emailVerified !== false) or.push({ email: user.email });
  return or;
};

const pendingIdsFor = async (userId, groupId) => {
  const user = await User.findById(userId).select('phone phoneKey email emailVerified').lean();
  const or = user ? keysOf(user) : [];
  if (!or.length) return [];
  return PendingInvite.find({ group: groupId, status: 'pending', $or: or }).distinct('_id');
};

/**
 * A member invites contacts by phone number or email. For each contact the
 * answer says what happened:
 *
 *   on_app    an account has that number or address: `user` is who, and the
 *             app can add them with POST /groups/:id/members
 *   member    that account is in the group already
 *   invited   remembered, to be offered when they sign up
 *   invalid   neither a phone number nor an email address
 */
const inviteContacts = async (groupId, actor, contacts) => {
  const group = await groupService.getGroupForMember(groupId, actor._id);
  const memberIds = new Set(group.members.map((member) => String(member._id ?? member)));

  const entries = contacts.map((contact) => ({
    contact,
    phoneKey: phoneKey(contact.phone),
    email: emailKey(contact.email),
  }));
  const { byPhone, byEmail } = await accountsFor(
    {
      phoneKeys: entries.map((entry) => entry.phoneKey).filter(Boolean),
      emails: entries.map((entry) => entry.email).filter(Boolean),
    },
    actor._id
  );

  const results = [];
  for (const entry of entries) {
    const base = { phone: entry.contact.phone ?? null, email: entry.contact.email ?? null };
    if (!entry.phoneKey && !entry.email) {
      results.push({ ...base, status: 'invalid' });
      continue;
    }
    const account = (entry.phoneKey && byPhone.get(entry.phoneKey)) || (entry.email && byEmail.get(entry.email));
    if (account) {
      results.push({
        ...base,
        status: memberIds.has(String(account._id)) ? 'member' : 'on_app',
        user: publicUser(account),
      });
      continue;
    }
    // One invite per contact and group: inviting again renews it.
    const match = entry.phoneKey ? { phoneKey: entry.phoneKey } : { email: entry.email };
    await PendingInvite.findOneAndUpdate(
      { group: group._id, ...match },
      {
        $set: {
          invitedBy: actor._id,
          phoneKey: entry.phoneKey,
          email: entry.email,
          name: String(entry.contact.name ?? '').trim().slice(0, 80),
          status: 'pending',
          expiresAt: new Date(Date.now() + PendingInvite.INVITE_DAYS * 24 * 60 * 60 * 1000),
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    results.push({ ...base, status: 'invited' });
  }
  return results;
};

const toInvite = (invite) => ({
  _id: invite._id,
  group: {
    _id: invite.group._id,
    name: invite.group.name,
    groupType: invite.group.groupType ?? 'trip',
    memberCount: invite.group.members?.length ?? 0,
  },
  invitedBy: invite.invitedBy ? { _id: invite.invitedBy._id, name: invite.invitedBy.name } : null,
  createdAt: invite.createdAt,
});

/**
 * The invites waiting for the signed-in person: sent to their phone number,
 * or to their email once it is verified. Groups they are already in, and
 * groups that are gone, are left out. One per group, the newest.
 */
const listPending = async (user) => {
  const or = keysOf(user);
  if (!or.length) return [];
  const invites = await PendingInvite.find({ status: 'pending', expiresAt: { $gt: new Date() }, $or: or })
    .sort({ updatedAt: -1 })
    .populate('group', 'name groupType members')
    .populate('invitedBy', 'name')
    .lean();
  const seen = new Set();
  return invites
    .filter((invite) => {
      if (!invite.group) return false;
      const id = String(invite.group._id);
      if (seen.has(id)) return false;
      if (invite.group.members.some((member) => String(member) === String(user._id))) return false;
      seen.add(id);
      return true;
    })
    .map(toInvite);
};

// An invite of mine, or 404: one sent to somebody else does not exist to me.
const ownInvite = async (user, inviteId) => {
  const or = keysOf(user);
  const invite = or.length ? await PendingInvite.findOne({ _id: inviteId, status: 'pending', $or: or }) : null;
  if (!invite) throw ApiError.notFound('This invite is no longer there');
  return invite;
};

/** "Join" on a pending invite. Resolves to the group. */
const acceptInvite = async (user, inviteId) => {
  const invite = await ownInvite(user, inviteId);
  const exists = await Group.exists({ _id: invite.group });
  if (!exists) {
    await invite.deleteOne();
    throw ApiError.notFound('That group no longer exists');
  }
  let group;
  try {
    group = await groupService.addMemberToGroup(invite.group, user._id, {});
  } catch (err) {
    // In it already (joined by link meanwhile): the invite is simply settled.
    if (err.statusCode !== 409) throw err;
    group = await groupService.getGroupForMember(invite.group, user._id);
  }
  const or = keysOf(user);
  await PendingInvite.updateMany({ group: invite.group, status: 'pending', $or: or }, { $set: { status: 'accepted' } });

  if (invite.invitedBy && String(invite.invitedBy) !== String(user._id)) {
    await notificationService.notifyUser({
      userId: invite.invitedBy,
      type: 'member',
      title: 'Invite accepted',
      body: `${user.name} joined "${group.name}" from your invite.`,
      groupId: group._id,
    });
  }
  return group;
};

/** "Not now": the invite is not offered again (a new one from the group is). */
const declineInvite = async (user, inviteId) => {
  const invite = await ownInvite(user, inviteId);
  await PendingInvite.updateMany(
    { group: invite.group, status: 'pending', $or: keysOf(user) },
    { $set: { status: 'declined' } }
  );
};

module.exports = {
  searchUsers,
  matchContacts,
  addMember,
  inviteContacts,
  listPending,
  acceptInvite,
  declineInvite,
};
