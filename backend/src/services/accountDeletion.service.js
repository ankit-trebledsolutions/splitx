const User = require('../models/User');
const Group = require('../models/Group');
const Task = require('../models/Task');
const Reminder = require('../models/Reminder');
const Photo = require('../models/Photo');
const PersonalExpense = require('../models/PersonalExpense');
const Budget = require('../models/Budget');
const SpendingOverride = require('../models/SpendingOverride');
const SpendingShare = require('../models/SpendingShare');
const Notification = require('../models/Notification');
const Wallet = require('../models/Wallet');
const CreditTransaction = require('../models/CreditTransaction');
const ApiError = require('../utils/ApiError');
const { ROLES } = require('../config/permissions');
const groupDeletion = require('./groupDeletion.service');
const supportService = require('./support.service');
const reminderSync = require('./reminderSync.service');
const appleRevoke = require('./appleRevoke.service');
const firebaseAuth = require('./firebaseAuth.service');
const avatarService = require('./avatar.service');
const realtime = require('../realtime/socket');
const { isGroupAdmin } = require('../utils/groupAdmins');

/**
 * DELETE /users/me: a person deletes their own account from the app.
 *
 * Unlike the admin panel's deletion (userDeletion.service), this never refuses
 * and never changes anybody else's money. The account's row stays, emptied, as
 * "Deleted user": shared expenses and payments keep pointing at it, so every
 * other member's balance stays exactly as it was, and the expense lists show
 * "Deleted user" where the name was.
 *
 * What goes:
 *   - the profile: name, email, phone numbers, username, picture, bio, invite
 *     code, password, push tokens, and the Google / Apple / phone links (so
 *     the same email or number can sign up again as somebody new);
 *   - their own things: personal expenses, budgets, spending changes, tasks
 *     that were theirs alone, reminders they set, notifications, credits,
 *     support reports, and face tags on photos;
 *   - their membership of every group (a group with nobody else in it goes);
 *   - Apple's sign-in (revoked with Apple) and Firebase's phone sign-in.
 *
 * What stays, for the other members: shared expenses and payments, chat
 * messages, photos added to group albums, trip plans, all shown as from
 * "Deleted user".
 */

const DELETED_NAME = 'Deleted user';
const STAFF = [ROLES.ADMIN, ROLES.SUPER_ADMIN];

const same = (a, b) => String(a) === String(b);

// Groups: those with nobody else in them go entirely; from the rest the person
// is removed, and a group they ran gets a new admin.
const leaveGroups = async (userId) => {
  const groups = await Group.find({ members: userId }).select('members admins admin createdBy').lean();

  for (const group of groups.filter((g) => g.members.length <= 1)) {
    // Only an admin may delete a group; somebody alone in one is its admin
    // in all but name if the admins it had left before them.
    if (!isGroupAdmin(group, userId)) {
      await Group.updateOne({ _id: group._id }, { $set: { admin: userId, admins: [userId] } });
    }
    await groupDeletion.deleteGroup(group._id, userId);
  }

  await Group.updateMany({ members: userId }, { $pull: { members: userId, mutedBy: userId, admins: userId } });

  // Where other admins stay, the first of them becomes `admin`. Where they
  // were the only one, the creator takes over if they are still in the group,
  // otherwise the longest-standing member.
  const orphaned = await Group.find({ admin: userId }).select('members createdBy admins');
  for (const group of orphaned) {
    if (group.admins.length) {
      [group.admin] = group.admins;
    } else {
      const creatorStays = group.createdBy && group.members.some((m) => same(m, group.createdBy));
      group.admin = creatorStays ? group.createdBy : group.members[0] || null;
      group.admins = group.admin ? [group.admin] : [];
    }
    await group.save({ validateBeforeSave: false });
  }
  // The groups that carry on without them.
  return groups.filter((g) => g.members.length > 1).map((g) => String(g._id));
};

// Tasks and reminders. Returns everyone whose phone has to re-read its alarms.
const clearTasksAndReminders = async (userId) => {
  const ringOn = new Set();
  const noteMembers = async (groupIds) => {
    if (!groupIds.length) return;
    const groups = await Group.find({ _id: { $in: groupIds } }).select('members').lean();
    groups.forEach((g) => g.members.forEach((m) => ringOn.add(String(m))));
  };

  // Personal ("Just me") tasks, and group tasks given to nobody but them.
  const gone = await Task.find({
    $or: [{ owner: userId }, { $and: [{ assignees: userId }, { assignees: { $size: 1 } }] }],
  })
    .select('_id group')
    .lean();
  const goneIds = gone.map((t) => t._id);

  // Reminders they set, and those that belonged to the tasks above.
  const reminders = await Reminder.find({ $or: [{ createdBy: userId }, { task: { $in: goneIds } }] })
    .select('_id group')
    .lean();
  const reminderIds = reminders.map((r) => r._id);
  await noteMembers([...new Set([...gone, ...reminders].map((x) => x.group).filter(Boolean).map(String))]);

  await Promise.all([
    Task.deleteMany({ _id: { $in: goneIds } }),
    // The early ring that goes with a reminder goes with it.
    Reminder.deleteMany({ $or: [{ _id: { $in: reminderIds } }, { earlyOf: { $in: reminderIds } }] }),
  ]);

  // Shared tasks and reminders that stay: they are simply no longer in them.
  await Promise.all([
    Task.updateMany({ assignees: userId }, { $pull: { assignees: userId } }),
    Task.updateMany({ claimedBy: userId }, { $set: { claimedBy: null } }),
    Reminder.updateMany(
      { $or: [{ assignees: userId }, { mutedBy: userId }, { armedBy: userId }] },
      { $pull: { assignees: userId, mutedBy: userId, armedBy: userId } }
    ),
  ]);
  return ringOn;
};

// The uploaded profile photo goes too, from the bucket.
const eraseProfile = async (userId) => {
  const now = new Date();
  const photo = await avatarService.currentFile(userId);
  await User.updateOne(
    { _id: userId },
    {
      $set: {
        name: DELETED_NAME,
        avatar: null,
        bio: '',
        pushTokens: [],
        chatStackTokens: [],
        voipTokens: [],
        lastSeenAt: null,
        isActive: false,
        deletedAt: now,
        // Every session signed in before now ends (utils/sessionToken.js).
        sessionsResetAt: now,
      },
      $unset: {
        email: 1,
        emailVerified: 1,
        emailUnproven: 1,
        password: 1,
        otp: 1,
        googleId: 1,
        appleId: 1,
        avatarFile: 1,
        appleRefreshToken: 1,
        username: 1,
        phone: 1,
        phoneKey: 1,
        verifiedPhone: 1,
        phoneVerifiedAt: 1,
        namePending: 1,
        inviteCode: 1,
        permissions: 1,
      },
    }
  );
  await avatarService.removeFile(photo);
};

/**
 * `authorizationCode`: optional, a fresh one from Sign in with Apple, for an
 * account that signed in with Apple and has no token kept from sign-in.
 * Resolves to what happened with Apple and Firebase, for the server log.
 */
const deleteOwnAccount = async (userId, { authorizationCode } = {}) => {
  const user = await User.findById(userId).select('+appleRefreshToken');
  if (!user || user.deletedAt) throw ApiError.notFound('Account not found');
  // An admin account removed from the app would leave the panel with one owner
  // fewer, possibly none. Staff accounts are removed from the panel instead.
  if (STAFF.includes(user.role)) {
    throw ApiError.forbidden('Admin accounts can only be deleted from the admin panel.');
  }

  // Outside services first: they need the links that are about to be erased.
  const outcome = {
    apple: user.appleId
      ? await appleRevoke.revokeForDeletion({ authorizationCode, sealedRefreshToken: user.appleRefreshToken })
      : 'not-linked',
    firebase: user.verifiedPhone ? await firebaseAuth.forgetPhone(user.verifiedPhone) : 'not-linked',
  };

  const sharedGroups = await leaveGroups(userId);
  const ringOn = await clearTasksAndReminders(userId);

  await Promise.all([
    PersonalExpense.deleteMany({ owner: userId }),
    Budget.deleteMany({ user: userId }),
    SpendingOverride.deleteMany({ user: userId }),
    SpendingShare.deleteMany({ user: userId }),
    Notification.deleteMany({ user: userId }),
    Wallet.deleteOne({ user: userId }),
    CreditTransaction.deleteMany({ user: userId }),
    // Face Scan keeps no picture of anybody's face; what links a person to
    // faces in the albums is the tags, and those go.
    Photo.updateMany({ taggedMembers: userId }, { $pull: { taggedMembers: userId } }),
    supportService.removeForUser(userId),
  ]);

  await eraseProfile(userId);
  realtime.disconnectUser(userId);

  // Phones that held alarms for what was removed re-read them, and open group
  // screens reload their member list, as when somebody leaves.
  ringOn.delete(String(userId));
  if (ringOn.size) reminderSync.refresh([...ringOn]);
  for (const groupId of sharedGroups) realtime.emitToGroup(groupId, 'group:changed', { groupId });

  console.log(`[account-deletion] account ${userId} deleted by its owner (apple: ${outcome.apple}, firebase: ${outcome.firebase})`);
  return outcome;
};

module.exports = { deleteOwnAccount, DELETED_NAME };
