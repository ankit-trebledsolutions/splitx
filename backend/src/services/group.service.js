const Group = require('../models/Group');
const Expense = require('../models/Expense');
const Task = require('../models/Task');
const User = require('../models/User');
const Payment = require('../models/Payment');
const ApiError = require('../utils/ApiError');
const notificationService = require('./notification.service');
const reminderSync = require('./reminderSync.service');
const regions = require('./regions.service');
const balanceService = require('./balance.service');
const { shareOf } = require('../utils/debts');
const { money, userCurrency } = require('../utils/money');
const { adminIdsOf, isGroupAdmin } = require('../utils/groupAdmins');

// Other people as every member may see them (Rishi's privacy brief, Dec 2026):
// name and photo, never their email or phone number.
const MEMBER_FIELDS = 'name avatar lastSeenAt';

/**
 * What a trip's destination becomes on the group. Picked from the lists
 * (`destination`: a country code and maybe a state code), it is checked
 * against them, given its names, and written as text too, which is what every
 * screen shows. Typed text alone (`location`, from older app builds and the
 * AI planner) is kept as it is, with no picked destination.
 */
const destinationFields = ({ destination, location } = {}) => {
  if (destination?.countryCode) {
    const picked = regions.resolve(destination);
    return { destination: picked, location: regions.labelOf(picked) };
  }
  return { destination: null, location: String(location ?? '').trim() };
};

const createGroup = async (userId, { name, description, groupType, totalDays, startDate, location, destination, lists }) => {
  const group = await Group.create({
    name,
    description,
    groupType,
    // Left out, the model gives the one plain list.
    ...(lists?.length ? { lists } : {}),
    totalDays: groupType === 'trip' ? totalDays : null,
    startDate: groupType === 'trip' ? startDate : null,
    ...(groupType === 'trip' ? destinationFields({ destination, location }) : { destination: null, location: '' }),
    createdBy: userId,
    admin: userId,
    admins: [userId],
    members: [userId],
  });
  return group.populate('members', MEMBER_FIELDS);
};

/**
 * Every group the user belongs to, newest activity first. Each one carries
 * what the user still owes and is still owed in it, as that group's Simplify
 * debts setting shows it (balance.service), found with one read across all of
 * their groups, so the groups list can show a balance per group without a
 * request per group.
 */
const listGroupsForUser = async (userId) => {
  const groups = await Group.find({ members: userId })
    .populate('members', MEMBER_FIELDS)
    .sort({ updatedAt: -1 });
  if (!groups.length) return [];

  const debts = await balanceService.debtsForGroups(groups);
  return groups.map((group) => ({
    ...group.toJSON(),
    balance: shareOf(debts.get(group._id.toString()) ?? [], userId),
  }));
};

const getGroupForMember = async (groupId, userId) => {
  const group = await Group.findById(groupId).populate('members', MEMBER_FIELDS);
  if (!group) throw ApiError.notFound('Group not found');
  const isMember = group.members.some((m) => m._id.equals(userId));
  if (!isMember) throw ApiError.forbidden('You are not a member of this group');
  return group;
};

/**
 * The itinerary and attractions belong to trips. The app hides those tabs for
 * every other kind of group; this is the same rule for anything that reaches
 * the API another way. Only adding is refused: whatever an older group already
 * holds can still be read and removed.
 */
const assertTripGroup = (group, message) => {
  if (group.groupType !== 'trip') throw new ApiError(400, message, { code: 'TRIP_ONLY' });
};

/**
 * Stays (where the group sleeps) belong to trips and events. Like the rule
 * above, the app hides the tab elsewhere and only adding is refused here: a
 * stay an older group already has can still be read, changed and removed.
 */
const STAY_GROUP_TYPES = new Set(['trip', 'event']);
const assertStayGroup = (group) => {
  if (!STAY_GROUP_TYPES.has(group.groupType)) {
    throw new ApiError(400, 'Only trip and event groups have stays.', { code: 'STAYS_TRIP_EVENT_ONLY' });
  }
};

// How many members an invite preview names; the rest are a count.
const INVITE_PREVIEW_MEMBERS = 6;

/**
 * What an invite link shows before anyone joins: the group, who runs it and
 * who is in it. Nothing in it is private to members (the invite message
 * already names the group), and nothing changes. `userId` may be null (the
 * public page a link opens in a browser), in which case `alreadyMember` is
 * simply false.
 */
const previewInvite = async (inviteCode, userId) => {
  const group = await Group.findOne({ inviteCode: String(inviteCode).trim().toUpperCase() })
    .populate('members', 'name avatar')
    .populate('createdBy', 'name')
    .populate('admin', 'name')
    .lean();
  if (!group) throw new ApiError(404, 'This invite link is not valid', { code: 'INVITE_NOT_FOUND' });
  const admin = group.admin ?? group.createdBy;
  const members = group.members ?? [];
  return {
    code: group.inviteCode,
    group: {
      _id: group._id,
      name: group.name,
      description: group.description ?? '',
      groupType: group.groupType,
      location: group.location ?? '',
      startDate: group.startDate ?? null,
      totalDays: group.totalDays ?? null,
      memberCount: members.length,
      members: members
        .slice(0, INVITE_PREVIEW_MEMBERS)
        .map((m) => ({ _id: m._id, name: m.name, avatar: m.avatar ?? null })),
    },
    invitedBy: admin ? { _id: admin._id, name: admin.name } : null,
    alreadyMember: Boolean(userId) && members.some((m) => sameId(m._id, userId)),
  };
};

const joinGroupByCode = async (userId, inviteCode) => {
  const group = await Group.findOne({ inviteCode: inviteCode.toUpperCase() });
  if (!group) throw ApiError.notFound('No group found for that invite code');
  if (group.members.some((m) => m.equals(userId))) {
    throw ApiError.conflict('You are already a member of this group');
  }
  group.members.push(userId);
  await group.save();
  await group.populate('members', MEMBER_FIELDS);
  // The group's reminders now ring for them too.
  reminderSync.refresh([userId]);

  const joiner = group.members.find((m) => m._id.equals(userId));
  await notificationService.notifyGroup({
    groupId: group._id,
    actorId: userId,
    type: 'member',
    title: 'Friend Joined the Group',
    body: `${joiner?.name ?? 'Someone'} has joined your "${group.name}" group.`,
  });

  return group;
};

/**
 * Puts someone in a group without a code: a member added them
 * (`addedBy`, who is then named in their push), or they took up an invite
 * that was waiting for them. Resolves to the group. 409 when they are in it.
 */
const addMemberToGroup = async (groupId, userId, { addedBy = null } = {}) => {
  // $addToSet with the "not in it yet" filter: two taps cannot add them twice.
  const group = await Group.findOneAndUpdate(
    { _id: groupId, members: { $ne: userId } },
    { $addToSet: { members: userId } },
    { new: true }
  );
  if (!group) {
    if (await Group.exists({ _id: groupId })) throw ApiError.conflict('They are already a member of this group');
    throw ApiError.notFound('Group not found');
  }
  await group.populate('members', MEMBER_FIELDS);
  // The group's reminders now ring for them too.
  reminderSync.refresh([userId]);

  const joiner = group.members.find((m) => m._id.equals(userId));
  const name = joiner?.name ?? 'Someone';
  if (addedBy) {
    await notificationService.notifyUser({
      userId,
      type: 'member',
      title: `You were added to "${group.name}"`,
      body: `${addedBy.name ?? 'A member'} added you to the group. Tap to open it.`,
      groupId: group._id,
    });
  }
  // Everyone else, apart from the person who did the adding.
  await notificationService.notifyGroup({
    groupId: group._id,
    actorId: addedBy?._id ?? userId,
    type: 'member',
    title: 'Friend Joined the Group',
    body: addedBy
      ? `${addedBy.name ?? 'A member'} added ${name} to your "${group.name}" group.`
      : `${name} has joined your "${group.name}" group.`,
    exceptIds: addedBy ? [userId] : [],
  });
  require('../realtime/socket').emitToGroup(String(group._id), 'group:changed', { groupId: String(group._id) });
  return group;
};

const sameId = (a, b) => a.toString() === b.toString();

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Everything a member still owes or is owed in a group, as one sum: the amount
 * that has to reach zero before they can leave or be removed. Read the way the
 * group shows it: with Simplify debts on, someone whose debts all pass through
 * them (they owe one person what another owes them) is free to go.
 */
const outstandingFor = async (group, userId) => {
  const { youOwe, owedToYou } = shareOf(await balanceService.debtsForGroup(group), userId);
  return round2(youOwe + owedToYou);
};

// Takes someone out of the group document and off its live chat room.
const detachMember = async (group, userId) => {
  group.members = group.members.filter((m) => !sameId(m._id, userId));
  group.mutedBy = group.mutedBy.filter((m) => !sameId(m, userId));
  // Off the admin list too. Callers make sure someone is left on it (leaving
  // hands over first; removing is done by an admin who stays).
  const admins = adminIdsOf(group).filter((id) => !sameId(id, userId));
  if (admins.length) {
    group.admins = admins;
    [group.admin] = admins;
  }
  await group.save();
  // Required lazily: the realtime layer, message service and reminder service
  // all depend on this module.
  require('../realtime/socket').removeFromGroup(userId, group._id);
  await require('./reminder.service').forgetMember(group._id, userId);
  // Their phone is no longer waited on: ticks may turn blue.
  await require('./messageReceipts.service').forgetMember(group._id, userId);
  // Out of the group's call too, and kept out of it. Not awaited: leaving must
  // not wait on Stream (the call sweep catches anything this misses).
  require('./callAccess.service').memberLeft(group._id, userId);
};

const postSystem = (groupId, text) => require('./message.service').postSystem(groupId, text);

/**
 * Leave a group. When other admins stay, nobody needs to take over. The last
 * admin hands the role over on the way out: automatically when only one other
 * member remains, otherwise to the `newAdminId` they chose. An admin who
 * chooses someone anyway (older app builds always ask) makes them an admin too.
 */
const leaveGroup = async (groupId, userId, { newAdminId } = {}) => {
  const group = await getGroupForMember(groupId, userId);
  if ((await outstandingFor(group, userId)) >= 0.01) {
    throw ApiError.badRequest('Settle your balance before leaving the group');
  }

  const leaver = group.members.find((m) => sameId(m._id, userId));
  const others = group.members.filter((m) => !sameId(m._id, userId));

  const admins = adminIdsOf(group);
  const staying = admins.filter((id) => !sameId(id, userId));
  let nextAdmin = null;
  if (admins.some((id) => sameId(id, userId)) && others.length) {
    if (!staying.length && others.length === 1) [nextAdmin] = others;
    else if (newAdminId) {
      nextAdmin = others.find((m) => sameId(m._id, newAdminId));
      if (!nextAdmin) throw ApiError.badRequest('The new admin must be a member of this group');
    } else if (!staying.length) {
      throw ApiError.badRequest('Choose a new admin before leaving the group');
    }
    // Someone who already runs the group is not news.
    if (nextAdmin && staying.some((id) => sameId(id, nextAdmin._id))) nextAdmin = null;
    if (nextAdmin) staying.push(String(nextAdmin._id));
  }
  if (others.length && staying.length) {
    group.admins = staying;
    [group.admin] = staying;
  }

  await detachMember(group, userId);

  await postSystem(groupId, `${leaver.name} left the group`);
  if (nextAdmin) await postSystem(groupId, `${nextAdmin.name} is now a group admin`);

  await notificationService.notifyGroup({
    groupId,
    actorId: userId,
    type: 'member',
    title: 'Member Left',
    body: nextAdmin
      ? `${leaver.name} left "${group.name}". ${nextAdmin.name} is now an admin.`
      : `${leaver.name} left "${group.name}".`,
  });

  return group;
};

// Admin only. The removed person is told directly, since they are no longer in the group.
const removeMember = async (groupId, adminId, memberId) => {
  const group = await getGroupForMember(groupId, adminId);
  if (!isGroupAdmin(group, adminId)) {
    throw ApiError.forbidden('Only a group admin can remove members');
  }
  if (sameId(memberId, adminId)) throw ApiError.badRequest('Use leave group to remove yourself');

  const member = group.members.find((m) => sameId(m._id, memberId));
  if (!member) throw ApiError.notFound('That person is not a member of this group');
  if ((await outstandingFor(group, memberId)) >= 0.01) {
    throw ApiError.badRequest(`Settle ${member.name}'s balance before removing them`);
  }

  const admin = group.members.find((m) => sameId(m._id, adminId));
  await detachMember(group, memberId);

  await postSystem(groupId, `${member.name} was removed by ${admin.name}`);

  await notificationService.notifyUser({
    userId: memberId,
    type: 'member',
    title: 'Removed from Group',
    body: `${admin.name} removed you from "${group.name}".`,
  });
  await notificationService.notifyGroup({
    groupId,
    actorId: adminId,
    type: 'member',
    title: 'Member Removed',
    body: `${member.name} was removed from "${group.name}" by ${admin.name}.`,
  });

  return group;
};

/**
 * Makes a member a group admin too (`role` 'admin'), or a plain member again
 * ('member'), like WhatsApp's "Make group admin" / "Dismiss as admin". Admins
 * only. A group always keeps at least one admin: dismissing the last one is
 * 400 LAST_ADMIN. Asking for what is already so changes nothing and says
 * nothing in the chat. Resolves to the group as GET /groups/:id gives it.
 *
 * Both changes are made in one step in the database, so two admins
 * dismissing each other at the same moment cannot leave the group with none.
 */
const setMemberRole = async (groupId, actorId, memberId, role) => {
  let group = await getGroupForMember(groupId, actorId);
  if (!isGroupAdmin(group, actorId)) {
    throw new ApiError(403, 'Only a group admin can change who is an admin.', { code: 'ADMIN_ONLY' });
  }
  const member = group.members.find((m) => sameId(m._id, memberId));
  if (!member) throw ApiError.notFound('That person is not a member of this group');
  const actor = group.members.find((m) => sameId(m._id, actorId));

  // Groups the start-up step has not reached yet get their list written
  // first, so the steps below work on the real one.
  const current = adminIdsOf(group);
  if (!group.admins?.length) {
    await Group.updateOne(
      { _id: group._id, $or: [{ admins: { $exists: false } }, { admins: { $size: 0 } }] },
      { $set: { admins: current, admin: current[0] } }
    );
  }

  const makeAdmin = role === 'admin';
  if (makeAdmin === current.includes(String(memberId))) return group;

  let changed;
  if (makeAdmin) {
    changed = await Group.updateOne(
      { _id: group._id, members: member._id },
      { $addToSet: { admins: member._id } }
    );
  } else {
    // Only while somebody else is still an admin after it.
    changed = await Group.updateOne(
      { _id: group._id, admins: { $all: [member._id], $elemMatch: { $ne: member._id } } },
      { $pull: { admins: member._id } }
    );
  }
  group = await getGroupForMember(groupId, actorId);
  if (!changed.modifiedCount) {
    const nowAdmin = isGroupAdmin(group, memberId);
    if (nowAdmin === makeAdmin) return group; // someone else got there first
    if (!makeAdmin) {
      throw new ApiError(400, 'A group needs at least one admin. Make someone else an admin first.', {
        code: 'LAST_ADMIN',
      });
    }
    throw ApiError.notFound('That person is not a member of this group');
  }

  // `admin` stays the first admin, for app builds that know only one.
  const [first] = adminIdsOf(group);
  if (!sameId(group.admin ?? '', first)) {
    await Group.updateOne({ _id: group._id }, { $set: { admin: first } });
    group.admin = first;
  }

  const who = actor?.name ?? 'Someone';
  const text = makeAdmin
    ? `${who} made ${member.name} an admin`
    : sameId(memberId, actorId)
      ? `${who} is no longer an admin`
      : `${who} dismissed ${member.name} as admin`;
  await postSystem(groupId, text);
  require('../realtime/socket').emitToGroup(String(group._id), 'group:changed', { groupId: String(group._id) });
  // The person it is about hears of it, a push and an entry in their list
  // (Rishi's brief, 12 Dec 2026). Nobody else does, nor someone dismissing
  // themselves. A tap opens the group.
  if (!sameId(memberId, actorId)) {
    await notificationService.notifyUser({
      userId: member._id,
      type: 'member',
      pushType: 'group',
      title: group.name,
      body: makeAdmin ? `${who} made you an admin` : `${who} removed you as admin`,
      groupId: group._id,
    });
  }
  return group;
};

// Muting silences device pushes and other members' reminder alarms; the in-app
// notification list still fills.
const setMuted = async (groupId, userId, muted) => {
  await getGroupForMember(groupId, userId);
  await Group.updateOne(
    { _id: groupId },
    muted ? { $addToSet: { mutedBy: userId } } : { $pull: { mutedBy: userId } }
  );
  reminderSync.refresh([userId]);
  return { muted };
};

/**
 * Fills in or changes a trip's destination after the fact. Admin only, like
 * the other things that change a group for everyone; trips only, because
 * nothing else reads it. Takes what createGroup takes: a picked country and
 * state, or typed text. The AI planner writes the text field on a successful
 * plan (see savePlan in aiItinerary.service).
 */
const setDestination = async (groupId, userId, body) => {
  const group = await getGroupForMember(groupId, userId);
  assertTripGroup(group, 'Only trip groups have a destination.');
  if (!isGroupAdmin(group, userId)) {
    throw new ApiError(403, 'Only a group admin can change the destination.', {
      code: 'DESTINATION_FORBIDDEN',
    });
  }
  Object.assign(group, destinationFields(body));
  // Not activity in the group: it must not jump to the top of the list.
  await group.save({ timestamps: false });
  return group;
};

/**
 * Changes which lists the group's Tasks tab shows, and in what order. Admin
 * only, like the other things that change a group for everyone. Tasks keep
 * the list they were put in: taking a list off the tabs hides nothing for
 * good, adding it back shows them again.
 */
const updateGroup = async (groupId, userId, { lists }) => {
  const group = await getGroupForMember(groupId, userId);
  if (!isGroupAdmin(group, userId)) {
    throw new ApiError(403, 'Only a group admin can change the lists.', { code: 'LISTS_FORBIDDEN' });
  }
  if (lists !== undefined) group.lists = lists;
  // Not activity in the group: it must not jump to the top of the list.
  await group.save({ timestamps: false });
  require('../realtime/socket').emitToGroup(String(group._id), 'group:changed', { groupId: String(group._id) });
  return group;
};

/**
 * The people behind some user ids, as MEMBER_FIELDS documents: the group's
 * members as already loaded, plus one lookup for anyone who has since left.
 */
const peopleIn = async (group, userIds) => {
  const people = new Map(group.members.map((m) => [m._id.toString(), m]));
  const missing = userIds.filter((id) => !people.has(id));
  if (missing.length) {
    const former = await User.find({ _id: { $in: missing } }).select(MEMBER_FIELDS);
    for (const person of former) people.set(person._id.toString(), person);
  }
  return people;
};

/**
 * Net balance per member: positive = the group owes them, negative = they owe.
 * Also returns a minimal list of settlement transfers (greedy matching).
 */
const computeBalances = async (group) => {
  // Plain ids and amounts only, rather than every expense with its payer and
  // shares populated: that took seconds for a big group, on the one thread
  // every other request needs.
  const expenses = await Expense.find({ group: group._id })
    .select('paidBy amount splits.user splits.amount')
    .lean();

  const net = new Map(); // userId -> net, in order of first appearance
  const add = (userId, amount) => {
    const key = userId.toString();
    net.set(key, (net.get(key) ?? 0) + amount);
  };

  for (const expense of expenses) {
    add(expense.paidBy, expense.amount);
    for (const split of expense.splits ?? []) {
      add(split.user, -split.amount);
    }
  }

  const people = await peopleIn(group, [...net.keys()]);
  const balances = [...net.entries()]
    // Someone whose account is gone has nobody to show.
    .filter(([userId]) => people.has(userId))
    .map(([userId, amount]) => ({ user: people.get(userId), net: Math.round(amount * 100) / 100 }));

  // Greedy settlement: repeatedly match the largest debtor with the largest creditor.
  const debtors = balances.filter((b) => b.net < -0.005).map((b) => ({ ...b }));
  const creditors = balances.filter((b) => b.net > 0.005).map((b) => ({ ...b }));
  debtors.sort((a, b) => a.net - b.net);
  creditors.sort((a, b) => b.net - a.net);

  const settlements = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amount = Math.min(-debtors[i].net, creditors[j].net);
    settlements.push({
      from: debtors[i].user,
      to: creditors[j].user,
      amount: Math.round(amount * 100) / 100,
    });
    debtors[i].net += amount;
    creditors[j].net -= amount;
    if (debtors[i].net > -0.005) i += 1;
    if (creditors[j].net < 0.005) j += 1;
  }

  return Object.assign(balances, { settlements });
};

/**
 * Who owes whom in a group right now, as its Simplify debts setting shows it:
 * { simplifyDebts, debts: [{ from, to, amount }] with each person's name,
 * you: { youOwe, owedToYou, net } }. Feeds the Balances card on the Expenses
 * tab (through expenseTotals) and GET /groups/:id/balances.
 */
const balanceSheet = async (group, userId) => {
  const debts = await balanceService.debtsForGroup(group);
  const people = await peopleIn(group, [...new Set(debts.flatMap((d) => [d.from, d.to]))]);
  const person = (id) => {
    const p = people.get(id);
    return p ? { _id: p._id, name: p.name } : null;
  };
  return {
    simplifyDebts: Boolean(group.simplifyDebts),
    debts: debts
      .map((d) => ({ from: person(d.from), to: person(d.to), amount: d.amount }))
      // Someone whose account is gone has nobody to show.
      .filter((d) => d.from && d.to),
    you: shareOf(debts, userId),
  };
};

const getBalances = async (groupId, userId) => {
  const group = await getGroupForMember(groupId, userId);
  const [balances, sheet] = await Promise.all([computeBalances(group), balanceSheet(group, userId)]);
  return { balances: [...balances], settlements: balances.settlements, ...sheet };
};

/**
 * Switches Simplify debts for the whole group. Any member may: it changes how
 * balances are shown and paid, never how much anyone owes overall. The chat
 * says who did it, so nobody is surprised by a new set of debts.
 */
const setSimplifyDebts = async (groupId, userId, enabled) => {
  const group = await getGroupForMember(groupId, userId);
  if (Boolean(group.simplifyDebts) === enabled) return { simplifyDebts: enabled };
  group.simplifyDebts = enabled;
  // Not activity in the group: it must not jump to the top of the list.
  await group.save({ timestamps: false });
  const me = group.members.find((m) => sameId(m._id, userId));
  await postSystem(groupId, `${me?.name ?? 'Someone'} turned ${enabled ? 'on' : 'off'} Simplify debts`);
  return { simplifyDebts: enabled };
};

/**
 * Admin controls: `chatLocked` (only admins can send messages) and
 * `callsDisabled` (nobody can start a call). Admins only. Only a value that
 * really changes does anything: a line in the chat saying who changed it, a
 * push to the members for the chat ones (not to the admin, not to anyone who
 * muted the group or has the chat open), and `group:settings` to the group's
 * room so open screens change at once. Resolves to the group as it now is.
 */
const SETTING_LINES = {
  chatLocked: {
    true: (who) => `${who} turned off chat. Only admins can send messages now.`,
    false: (who) => `${who} turned chat back on.`,
  },
  callsDisabled: {
    true: (who) => `${who} turned off calls for this group.`,
    false: (who) => `${who} turned calls back on.`,
  },
};

const updateSettings = async (groupId, userId, patch) => {
  const group = await getGroupForMember(groupId, userId);
  if (!isGroupAdmin(group, userId)) {
    throw new ApiError(403, 'Only a group admin can change this.', { code: 'ADMIN_ONLY' });
  }
  const changes = {};
  for (const key of Object.keys(SETTING_LINES)) {
    if (typeof patch[key] === 'boolean' && Boolean(group[key]) !== patch[key]) changes[key] = patch[key];
  }
  if (!Object.keys(changes).length) return group;

  // Only from the value the admin saw, so two admins flipping at once post one line each way at most.
  const filter = { _id: group._id };
  for (const [key, value] of Object.entries(changes)) filter[key] = value ? { $ne: true } : true;
  // Not activity in the group: it must not jump to the top of the list.
  const written = await Group.updateOne(filter, { $set: changes }, { timestamps: false });
  const fresh = await getGroupForMember(groupId, userId);
  if (!written.modifiedCount) return fresh;

  const who = group.members.find((m) => sameId(m._id, userId))?.name ?? 'An admin';
  const realtime = require('../realtime/socket');
  for (const [key, value] of Object.entries(changes)) {
    const text = SETTING_LINES[key][value](who);
    // eslint-disable-next-line no-await-in-loop
    await postSystem(groupId, text);
    if (key === 'chatLocked') {
      try {
        const muted = new Set((fresh.mutedBy ?? []).map(String));
        const to = fresh.members
          .map((m) => String(m._id ?? m))
          .filter((id) => id !== String(userId) && !muted.has(id) && !realtime.isViewingGroup(id, fresh._id));
        if (to.length) {
          require('./push.service').sendToUsers(to, {
            title: fresh.name,
            body: text,
            data: { type: 'chat', groupId: String(fresh._id), groupName: fresh.name },
          });
        }
      } catch (err) {
        console.error('[group] settings push not sent:', err.message);
      }
    }
  }
  realtime.emitToGroup(String(fresh._id), 'group:settings', {
    groupId: String(fresh._id),
    chatLocked: Boolean(fresh.chatLocked),
    callsDisabled: Boolean(fresh.callsDisabled),
  });
  return fresh;
};

/**
 * "X paid Y this much", recorded by X or by Y: the Settle up button on the
 * Balances card. Both must be members. Any positive amount is taken (the app
 * sends what is owed); paying more than that leaves Y owing X the rest.
 * Resolves to the group's balance sheet after it.
 */
const recordPayment = async (groupId, userId, { from, to, amount }) => {
  const group = await getGroupForMember(groupId, userId);
  const payerId = String(from ?? userId);
  const receiverId = String(to ?? userId);
  if (payerId === receiverId) throw ApiError.badRequest('A payment needs two different people');
  if (payerId !== String(userId) && receiverId !== String(userId)) {
    throw ApiError.forbidden('You can only record a payment you made or received');
  }
  const payer = group.members.find((m) => sameId(m._id, payerId));
  const receiver = group.members.find((m) => sameId(m._id, receiverId));
  if (!payer || !receiver) throw ApiError.badRequest('Both people must be members of this group');

  const value = round2(amount);
  if (value < 0.01) throw ApiError.badRequest('Amount must be greater than 0');

  await Payment.create({ group: group._id, from: payer._id, to: receiver._id, amount: value, createdBy: userId });
  await balanceService.reconcile(group._id);

  // The chat line is one for everyone: in the currency of whoever recorded it.
  const recorder = await User.findById(userId).select('currency').lean();
  const textIn = (currency) => `${payer.name} paid ${receiver.name} ${money(value, currency)}`;
  await postSystem(groupId, textIn(userCurrency(recorder)));
  const other = sameId(payer._id, userId) ? receiver : payer;
  await notificationService.notifyUser({
    userId: other._id,
    groupId: group._id,
    type: 'expense',
    title: 'Payment recorded',
    // The other person reads it in theirs.
    body: (currency) => `${textIn(currency)} in "${group.name}".`,
  });

  return balanceSheet(group, userId);
};

// Ignore net differences under this when deciding contribution badges.
const MONEY_EPSILON = 5;

/**
 * The contribution dashboard: money fairness (paid vs fair share) combined
 * with effort fairness (tasks done vs assigned), per member and group-wide.
 */
const getContributions = async (groupId, userId) => {
  const group = await getGroupForMember(groupId, userId);
  // Just the fields counted below, as plain objects.
  const [expenses, tasks] = await Promise.all([
    Expense.find({ group: groupId }).select('amount paidBy splits.user splits.amount').lean(),
    Task.find({ group: groupId }).select('assignees createdBy status').lean(),
  ]);

  const totalExpenses = round2(expenses.reduce((sum, e) => sum + e.amount, 0));
  const tasksTotal = tasks.length;
  const tasksCompleted = tasks.filter((t) => t.status === 'done').length;

  // Seed one stat row per member so members with no activity still appear.
  const stats = new Map();
  for (const member of group.members) {
    stats.set(member._id.toString(), {
      user: member,
      paid: 0,
      fairShare: 0,
      tasksAssigned: 0,
      tasksDone: 0,
    });
  }

  for (const expense of expenses) {
    const payer = stats.get(expense.paidBy.toString());
    if (payer) payer.paid += expense.amount;
    for (const split of expense.splits ?? []) {
      const owner = stats.get(split.user.toString());
      if (owner) owner.fairShare += split.amount;
    }
  }

  for (const task of tasks) {
    // Unassigned tasks count toward whoever created them.
    const owners = task.assignees?.length ? task.assignees : [task.createdBy];
    for (const ownerId of owners) {
      const owner = stats.get(ownerId.toString());
      if (!owner) continue;
      owner.tasksAssigned += 1;
      if (task.status === 'done') owner.tasksDone += 1;
    }
  }

  const members = [...stats.values()]
    .map((s) => {
      const net = round2(s.paid - s.fairShare);
      let badge = 'balanced';
      if (net < -MONEY_EPSILON) badge = 'owes-balance';
      else if (net > MONEY_EPSILON) badge = 'contributed-extra';
      else if (s.tasksAssigned > 0 && s.tasksDone / s.tasksAssigned < 0.5) badge = 'owes-effort';
      return {
        user: s.user,
        expensesPaid: round2(s.paid),
        fairShare: round2(s.fairShare),
        net,
        tasksAssigned: s.tasksAssigned,
        tasksDone: s.tasksDone,
        badge,
      };
    })
    .sort((a, b) => b.expensesPaid - a.expensesPaid);

  // Minimal total transfer to make everyone even (sum of what debtors owe).
  const adjustmentsNeeded = round2(
    members.reduce((sum, m) => sum + Math.max(0, -m.net), 0)
  );

  // Balance score: half money fairness, half task completion.
  const moneyScore = totalExpenses > 0 ? Math.max(0, 1 - adjustmentsNeeded / totalExpenses) : 1;
  const taskScore = tasksTotal > 0 ? tasksCompleted / tasksTotal : 1;
  const score = Math.round(((moneyScore + taskScore) / 2) * 100);

  const statusLabel = score >= 90 ? 'Fair' : score >= 70 ? 'Uneven' : 'Unbalanced';
  const headline =
    score >= 90 ? 'Almost Perfectly Balanced' : score >= 70 ? 'Slightly Uneven' : 'Time to Settle Up';

  const me = members.find((m) => m.user._id.equals(userId)) ?? null;

  return {
    totalExpenses,
    tasksCompleted,
    tasksTotal,
    score,
    statusLabel,
    headline,
    adjustmentsNeeded,
    members,
    me,
  };
};

module.exports = {
  createGroup,
  listGroupsForUser,
  getGroupForMember,
  assertTripGroup,
  assertStayGroup,
  previewInvite,
  joinGroupByCode,
  addMemberToGroup,
  leaveGroup,
  removeMember,
  setMemberRole,
  updateSettings,
  setMuted,
  setDestination,
  updateGroup,
  destinationFields,
  getBalances,
  balanceSheet,
  setSimplifyDebts,
  recordPayment,
  getContributions,
};
