const User = require('../models/User');
const Group = require('../models/Group');
const Expense = require('../models/Expense');
const Payment = require('../models/Payment');
const balanceService = require('./balance.service');
const { shareOf } = require('../utils/debts');
const Task = require('../models/Task');
const PersonalExpense = require('../models/PersonalExpense');
const spendingService = require('./spending.service');
const Budget = require('../models/Budget');
const SpendingOverride = require('../models/SpendingOverride');
const SpendingShare = require('../models/SpendingShare');
const Photo = require('../models/Photo');
const Face = require('../models/Face');
const rekognition = require('./rekognition.client');
const Message = require('../models/Message');
const Conversation = require('../models/Conversation');
const DirectMessage = require('../models/DirectMessage');
const Notification = require('../models/Notification');
const Reminder = require('../models/Reminder');
const Attraction = require('../models/Attraction');
const Stay = require('../models/Stay');
const ItineraryDay = require('../models/ItineraryDay');
const ItineraryJob = require('../models/ItineraryJob');
const ItineraryChat = require('../models/ItineraryChat');
const Wallet = require('../models/Wallet');
const CreditTransaction = require('../models/CreditTransaction');
const storage = require('../storage');
const ApiError = require('../utils/ApiError');
const groupDeletion = require('./groupDeletion.service');
const supportService = require('./support.service');

/**
 * Deleting a person, properly.
 *
 * Fourteen models hold references to a user document. Removing the user row on
 * its own leaves expenses with a payer who does not exist and groups listing a
 * member who is gone — which breaks the app for the OTHER people in those
 * groups, not just for the person being removed.
 *
 * So this does two things. It refuses outright when deletion would rewrite
 * somebody else's money, and it cleans up everything it safely can otherwise.
 * Suspending (isActive: false) remains the reversible option that never has to
 * refuse.
 */

/**
 * Outstanding money is the line — not involvement.
 *
 * An expense that is fully settled has already moved whatever money it was
 * going to move, so removing it changes nobody's balance. Only an UNSETTLED
 * share does, and only when it is between this person and somebody else:
 *
 *   - their own share is unsettled and somebody else paid  -> they owe
 *   - somebody else's share is unsettled and they paid     -> they are owed
 *
 * A person's unsettled share of an expense they paid for themselves is not a
 * debt to anyone, so it is ignored. Who pressed "settle" is irrelevant: the
 * payer may settle another member's share, and a share settled that way counts
 * exactly the same as one they settled themselves.
 */
const owesOrIsOwed = (expense, userId) => {
  const id = String(userId);
  const paidByUser = String(expense.paidBy) === id;
  return expense.splits.some((split) => {
    if (split.settled) return false;
    const splitIsUser = String(split.user) === id;
    // Their unsettled share of someone else's expense, or someone else's
    // unsettled share of theirs.
    return (splitIsUser && !paidByUser) || (!splitIsUser && paidByUser);
  });
};

const financialBlockers = async (userId, groupIds) => {
  if (groupIds.length === 0) return new Map();
  const involved = await Expense.find({
    group: { $in: groupIds },
    $or: [{ paidBy: userId }, { 'splits.user': userId }],
  })
    .select('group paidBy splits')
    .lean();

  const counts = new Map();
  involved.filter((e) => owesOrIsOwed(e, userId)).forEach((e) => {
    const key = String(e.group);
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  return counts;
};

/**
 * What would happen, without doing it. The admin panel can show this before
 * asking for confirmation, and deleteUser calls it again so the two can never
 * disagree.
 */
const planDeletion = async (userId) => {
  const user = await User.findById(userId);
  if (!user) throw ApiError.notFound('User not found');

  const groups = await Group.find({ members: userId }).select('name members simplifyDebts').lean();
  const soleMember = groups.filter((g) => g.members.length <= 1);
  const shared = groups.filter((g) => g.members.length > 1);

  const counts = await financialBlockers(userId, shared.map((g) => g._id));
  // Payments recorded from the Balances card can leave someone owing or owed
  // with no unsettled share of their own (they paid more than they owed).
  const debts = await balanceService.debtsForGroups(shared);
  for (const [groupId, groupDebts] of debts) {
    const { youOwe, owedToYou } = shareOf(groupDebts, userId);
    if ((youOwe || owedToYou) && !counts.get(groupId)) counts.set(groupId, 1);
  }
  const blocked = shared
    .filter((g) => counts.get(String(g._id)))
    .map((g) => ({ id: g._id, name: g.name, expenses: counts.get(String(g._id)) }));

  return {
    user,
    groupsToDelete: soleMember.map((g) => ({ id: g._id, name: g.name })),
    groupsToLeave: shared
      .filter((g) => !counts.get(String(g._id)))
      .map((g) => ({ id: g._id, name: g.name })),
    blocked,
    canDelete: blocked.length === 0,
  };
};

/**
 * `force`: the administrator saw the refusal below, was asked a second time,
 * and confirmed. The account goes anyway, and the money still open with other
 * members goes with it, the same way settled history does further down: what
 * they paid for is removed (nobody owes them for it any more), their share of
 * what others paid is taken out of those expenses (nobody is owed it any more),
 * and payments to or from them are dropped. The other members' balances change
 * accordingly; that is what the second question warns about.
 */
const deleteUser = async (userId, { force = false } = {}) => {
  const plan = await planDeletion(userId);

  if (!plan.canDelete && !force) {
    const names = plan.blocked.map((g) => `"${g.name}"`).join(', ');
    throw new ApiError(
      409,
      `This account has expenses in ${names}, shared with other people. ` +
        'Deleting it would change what those members owe each other. ' +
        'Settle or remove those expenses first, or suspend the account instead.',
      { code: 'USER_HAS_SHARED_EXPENSES', data: { blocked: plan.blocked, canForce: true } }
    );
  }
  if (!plan.canDelete) {
    const where = plan.blocked.map((g) => `${g.name} (${g.expenses})`).join(', ');
    console.warn(`[admin] account ${userId} deleted with open expenses in: ${where}`);
  }

  // Groups with open money that the person is now removed from: they are
  // left like any other shared group below.
  plan.forced = !plan.canDelete;

  // Groups nobody else is in go through the existing group cascade, which also
  // clears their stored files — those would otherwise sit in storage forever.
  for (const group of plan.groupsToDelete) {
    // Alone in it, they run it, even where the admins it had left before them
    // (only an admin may delete a group).
    await Group.updateOne({ _id: group.id }, { $set: { admin: userId, admins: [userId] } });
    await groupDeletion.deleteGroup(group.id, userId);
  }

  // Shared groups keep existing; the person simply stops being in them.
  await Group.updateMany(
    { members: userId },
    { $pull: { members: userId, mutedBy: userId, admins: userId } }
  );
  // A group whose admin just left would have nobody able to manage it, so the
  // creator takes over — and where the creator IS the one leaving, the first
  // remaining member does.
  // Where other admins stay, the first of them simply becomes `admin`.
  const orphaned = await Group.find({ admin: userId }).select('members createdBy admins');
  for (const group of orphaned) {
    if (group.admins.length) {
      [group.admin] = group.admins;
    } else {
      const heir = String(group.createdBy) === String(userId) ? group.members[0] : group.createdBy;
      group.admin = heir || null;
      group.admins = group.admin ? [group.admin] : [];
    }
    await group.save({ validateBeforeSave: false });
  }

  // Expenses in groups that still exist. Without `force`, reaching here means
  // nothing is outstanding, so none of this moves anybody's balance; with it,
  // the open amounts involving this person are dropped along with the rest.
  //
  // Two cases, because `paidBy`, `createdBy` and `splits[].user` are all
  // required fields — none can simply be blanked:
  //
  //   they paid       -> the expense is theirs; it goes entirely
  //   they took part  -> their settled share is removed and the total reduced
  //                      by it, which keeps the "splits must sum to amount"
  //                      rule true. The expense stays for the other members.
  // The others' shares of what they paid keep counting in the others' own
  // My spending (spec 3.3) once these expenses are gone.
  await spendingService.archiveShares({ paidBy: userId }, { except: userId });
  await Expense.deleteMany({ paidBy: userId });
  // Their payments, likewise: nothing is outstanding, so none of them still
  // counts towards anyone's balance.
  await Payment.deleteMany({ $or: [{ from: userId }, { to: userId }, { createdBy: userId }] });

  const shares = await Expense.find({ 'splits.user': userId });
  for (const expense of shares) {
    const mine = expense.splits.find((s) => String(s.user) === String(userId));
    expense.splits = expense.splits.filter((s) => String(s.user) !== String(userId));
    if (expense.splits.length === 0) {
      await expense.deleteOne();
      continue;
    }
    expense.amount = Number((expense.amount - (mine?.amount || 0)).toFixed(2));
    await expense.save({ validateBeforeSave: false });
  }

  // An expense they wrote down but somebody else paid for: the payer inherits
  // it, since `createdBy` cannot be empty and the payer is the person with the
  // strongest claim to it.
  const authored = await Expense.find({ createdBy: userId }).select('paidBy');
  for (const expense of authored) {
    await Expense.updateOne({ _id: expense._id }, { $set: { createdBy: expense.paidBy } });
  }

  // Everything else they own outright in groups that outlive them. Each of
  // these models points at the user with a required field, so the row cannot
  // survive without them.
  await Promise.all([
    // Personal ("Just me") tasks and reminders are covered here too: their
    // owner is their creator.
    Task.deleteMany({ $or: [{ createdBy: userId }, { owner: userId }] }),
    Reminder.deleteMany({ createdBy: userId }),
    // My spending: personal expenses, budgets, categories changed just for
    // them, and shares kept from deleted groups (spec 3).
    PersonalExpense.deleteMany({ owner: userId }),
    Budget.deleteMany({ user: userId }),
    SpendingOverride.deleteMany({ user: userId }),
    SpendingShare.deleteMany({ user: userId }),
    Attraction.deleteMany({ addedBy: userId }),
    Stay.deleteMany({ bookedBy: userId }),
    ItineraryDay.deleteMany({ createdBy: userId }),
    ItineraryJob.deleteMany({ requestedBy: userId }),
    ItineraryChat.deleteMany({ user: userId }),
  ]);

  // Photos carry stored files, so they go through storage rather than a plain
  // delete — otherwise the images stay in storage after the account is gone.
  const photos = await Photo.find({ uploadedBy: userId }).select('+storageKey storageProvider');
  for (const photo of photos) {
    if (photo.storageKey) {
      await storage.remove(photo.storageKey, photo.storageProvider).catch(() => {});
    }
  }
  await Photo.deleteMany({ uploadedBy: userId });
  // The faces fingerprinted in those photos go with them, in AWS too.
  const faceRows = await Face.find({ photo: { $in: photos.map((photo) => photo._id) }, awsFaceId: { $exists: true } })
    .select('group awsFaceId')
    .lean();
  await rekognition.forgetFaces(faceRows);
  await Face.deleteMany({ photo: { $in: photos.map((photo) => photo._id) } });

  // Direct conversations exist only between their participants, so they go with
  // the person, along with the messages inside them.
  const conversations = await Conversation.find({ participants: userId }).select('_id').lean();
  const conversationIds = conversations.map((c) => c._id);
  if (conversationIds.length) {
    await DirectMessage.deleteMany({ conversation: { $in: conversationIds } });
    await Conversation.deleteMany({ _id: { $in: conversationIds } });
  }

  // Traces in groups that still exist: detached rather than deleted, so the
  // remaining members' history does not develop holes.
  await Promise.all([
    Task.updateMany({ assignees: userId }, { $pull: { assignees: userId } }),
    Task.updateMany({ completedBy: userId }, { $set: { completedBy: null } }),
    Photo.updateMany({ taggedMembers: userId }, { $pull: { taggedMembers: userId } }),
    Message.updateMany({ readBy: userId }, { $pull: { readBy: userId } }),
    // Ticks, Message info and reactions: nothing left with their name on it,
    // and nobody's message waiting on a phone that is gone.
    Message.updateMany(
      { $or: [{ pendingFor: userId }, { unreadFor: userId }] },
      { $pull: { pendingFor: userId, unreadFor: userId } }
    ),
    Message.updateMany({ 'deliveries.user': userId }, { $pull: { deliveries: { user: userId } } }),
    Message.updateMany({ 'reads.user': userId }, { $pull: { reads: { user: userId } } }),
    Message.updateMany({ 'reactions.user': userId }, { $pull: { reactions: { user: userId } } }),
    Message.updateMany({ sender: userId }, { $set: { sender: null } }),
    Message.updateMany({ assignees: userId }, { $pull: { assignees: userId } }),
    // Rows that only concerned this person. Support reports carry screenshots,
    // so they go through storage as the photos above did.
    Notification.deleteMany({ user: userId }),
    supportService.removeForUser(userId),
    // Credits go with the account. Straight to the models rather than through
    // wallet.service, which requires admin.service, which requires this file.
    Wallet.deleteOne({ user: userId }),
    CreditTransaction.deleteMany({ user: userId }),
  ]);

  await User.deleteOne({ _id: userId });
  return plan;
};

module.exports = { planDeletion, deleteUser, owesOrIsOwed };
