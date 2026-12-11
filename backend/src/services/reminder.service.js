const Reminder = require('../models/Reminder');
const Group = require('../models/Group');
const Task = require('../models/Task');
const ApiError = require('../utils/ApiError');
const groupService = require('./group.service');
const messageService = require('./message.service');
const notificationService = require('./notification.service');
const reminderSync = require('./reminderSync.service');
const realtime = require('../realtime/socket');

const { addPeriod } = require('../utils/spendingRules');
const { isGroupAdmin } = require('../utils/groupAdmins');

const DAY_MS = 24 * 60 * 60 * 1000;
// Room for the request to travel and for a phone clock that runs a little fast.
const PAST_GRACE_MS = 60 * 1000;
// "My reminders" keeps what already rang for this long before dropping it.
const RECENT_MS = 30 * DAY_MS;

const WITH = [
  { path: 'createdBy', select: 'name avatar' },
  { path: 'group', select: 'name startDate totalDays mutedBy members admins admin createdBy' },
];

const sameId = (a, b) => String(a) === String(b);
const has = (list, userId) => (list ?? []).some((id) => sameId(id, userId));
const idOf = (value) => String(value?._id ?? value);
const creatorId = (reminder) => idOf(reminder.createdBy);

/**
 * How a reminder comes back: 'daily', 'weekly', 'monthly' or null. One saved
 * before `repeat` existed has only the weekly switch.
 */
const repeatKind = (reminder) => {
  if (reminder.repeat !== undefined && reminder.repeat !== null) return reminder.repeat;
  return reminder.repeatWeekly ? 'weekly' : null;
};

/**
 * What a request asks the repeat to be, or undefined when it leaves it alone.
 * `repeat` is the full choice. An app that only knows `repeatWeekly` turning
 * it off stops a weekly one, and leaves a daily or monthly one as it is (it
 * shows those as "not weekly" and sends that back).
 */
const wantedRepeat = (payload, current = null) => {
  if (payload.repeat !== undefined) return payload.repeat;
  if (payload.repeatWeekly === undefined) return undefined;
  if (payload.repeatWeekly) return 'weekly';
  return current === 'weekly' ? null : current;
};

// Both fields, set together.
const setRepeat = (reminder, kind) => {
  reminder.repeat = kind ?? null;
  reminder.repeatWeekly = kind === 'weekly';
};

// The same time one turn later.
const oneTurnOn = (reminder, at) => {
  const kind = repeatKind(reminder);
  if (kind === 'daily') return new Date(at.getTime() + DAY_MS);
  if (kind === 'weekly') return new Date(at.getTime() + 7 * DAY_MS);
  if (kind === 'monthly') return addPeriod(at, 'monthly', reminder.tz);
  return null;
};

/**
 * When a weekly reminder stops repeating: the end of the trip's last day. Null
 * (it repeats with no end) for groups without dates and for personal reminders.
 */
const repeatUntilFor = (group) => {
  if (!group?.startDate) return null;
  return new Date(new Date(group.startDate).getTime() + (group.totalDays ?? 1) * DAY_MS);
};

/**
 * 'me', 'assignees' or 'everyone'. Read from scope first, so reminders from
 * before `audience` existed, and anything an old app saves with only a scope,
 * come out right.
 */
const audienceKind = (reminder) => {
  if (reminder.scope !== 'group' || !reminder.group) return 'me';
  return reminder.audience === 'assignees' ? 'assignees' : 'everyone';
};

/**
 * Everyone the reminder is for, whether or not it rings for them. For "the
 * assignees" that is whoever the task is assigned to and still in the group;
 * with nobody assigned it falls back to whoever set it, so it never rings for
 * no one.
 */
const audienceOf = (reminder) => {
  const kind = audienceKind(reminder);
  if (kind === 'me') return [creatorId(reminder)];
  const members = reminder.group.members.map(String);
  if (kind === 'everyone') return members;
  const assigned = new Set((reminder.assignees ?? []).map(idOf));
  const picked = members.filter((id) => assigned.has(id));
  return picked.length ? picked : [creatorId(reminder)];
};

/**
 * Whether it rings on this person's phone. Their own reminders ring even in a
 * group they have muted: muting a group silences what other people set.
 */
const ringsFor = (reminder, userId) => {
  if (!reminder.enabled || has(reminder.mutedBy, userId)) return false;
  return sameId(creatorId(reminder), userId) || !has(reminder.group?.mutedBy, userId);
};

const ringersOf = (reminder) => audienceOf(reminder).filter((id) => ringsFor(reminder, id));

// What a phone needs to set the alarm. The same for everyone it rings for.
const alarmOf = (reminder) => ({
  _id: String(reminder._id),
  title: reminder.title,
  subtitle: reminder.subtitle,
  remindAt: reminder.remindAt,
  group: reminder.group ? idOf(reminder.group) : null,
  groupName: reminder.group?.name ?? null,
  task: reminder.task ? String(reminder.task) : null,
  repeat: repeatKind(reminder),
  repeatWeekly: repeatKind(reminder) === 'weekly',
  repeatUntil: repeatKind(reminder) ? repeatUntilFor(reminder.group) : null,
  // "Set by Rishi 🎙 from his watch" on a reminder made with Tell Daizo.
  via: reminder.via ?? null,
  setBy: reminder.via ? reminder.createdBy?.name ?? null : null,
});

/**
 * A reminder as one person sees it: who else muted it or has it set is nobody
 * else's business, so those lists become `muted` and `rings` for the asker.
 */
const present = (reminder, userId) => {
  const { mutedBy, armedBy, assignees, group, ...rest } = reminder.toObject();
  return {
    ...rest,
    group: group ? group._id : null,
    groupName: group?.name ?? null,
    audience: audienceKind(reminder),
    earlyMinutes: rest.earlyMinutes ?? null,
    // Set on the extra ring that "also ring 1 hour before" adds: the id of
    // the reminder it belongs to. Lists show the main one only.
    earlyOf: rest.earlyOf ?? null,
    muted: has(mutedBy, userId),
    // A shared reminder for the assignees is seen by all, heard by them.
    rings: ringsFor(reminder, userId) && audienceOf(reminder).includes(String(userId)),
    repeat: repeatKind(reminder),
    repeatWeekly: repeatKind(reminder) === 'weekly',
    repeatUntil: repeatKind(reminder) ? repeatUntilFor(group) : null,
  };
};

const assertFuture = (remindAt) => {
  if (new Date(remindAt).getTime() < Date.now() - PAST_GRACE_MS) {
    throw ApiError.badRequest('Pick a time in the future for the reminder');
  }
};

// Reminders this person may see: their groups' shared ones and their own private ones.
const visibleTo = async (userId) => {
  const groupIds = await Group.find({ members: userId }).distinct('_id');
  return {
    $or: [
      { scope: 'group', group: { $in: groupIds } },
      { scope: 'me', createdBy: userId },
    ],
  };
};

// Open screens reload their list. A private reminder only tells its owner.
const broadcast = (reminder, { toGroup = reminder.scope === 'group' } = {}) => {
  const groupId = reminder.group ? idOf(reminder.group) : null;
  if (toGroup && groupId) realtime.emitToGroup(groupId, 'reminder:changed', { groupId });
  else realtime.emitToUser(creatorId(reminder), 'reminder:changed', { groupId });
};

// A shared reminder shows up in the group chat and in the others' notifications.
const announce = async (reminder, actorId, { exceptIds = [] } = {}) => {
  const groupId = idOf(reminder.group);
  await messageService.postActivity({
    groupId,
    senderId: actorId,
    type: 'reminder',
    text: reminder.title,
    reminder: reminder._id,
    via: reminder.via,
    meta: reminder.via
      ? { kind: 'reminder', taskId: reminder.task?._id ?? reminder.task ?? null, reminderId: reminder._id, expenseId: null }
      : undefined,
  });
  await notificationService.notifyGroup({
    groupId,
    actorId,
    type: 'reminder',
    title: 'Reminder Set',
    body: `${reminder.createdBy?.name ?? 'Someone'} set a reminder: "${reminder.title}".`,
    // A task's reminder is about the task, and is cleared when it is done.
    entityId: reminder.task?._id ?? reminder.task ?? null,
    // Tell Daizo tells the people a reminder is for itself, in its own words.
    exceptIds,
  });
};

const listReminders = async (groupId, userId) => {
  await groupService.getGroupForMember(groupId, userId);
  // Personal reminders are only visible to whoever made them.
  // The early ring of a reminder is not a row of its own here.
  const reminders = await Reminder.find({
    group: groupId,
    earlyOf: null,
    $or: [{ scope: 'group' }, { scope: 'me', createdBy: userId }],
  })
    .populate(WITH)
    .sort({ remindAt: 1 });
  return reminders.map((reminder) => present(reminder, userId));
};

// Everything that can ring for this person, across groups, plus their personal ones.
const listMine = async (userId) => {
  const since = new Date(Date.now() - RECENT_MS);
  const reminders = await Reminder.find({
    $and: [
      await visibleTo(userId),
      // A repeating one keeps its date until the sweep moves it on, so it
      // stays listed however old that date is.
      {
        $or: [
          { remindAt: { $gte: since } },
          { repeatWeekly: true },
          { repeat: { $in: ['daily', 'weekly', 'monthly'] } },
        ],
      },
    ],
  })
    .populate(WITH)
    .sort({ remindAt: 1 })
    .limit(300);
  return reminders.map((reminder) => present(reminder, userId));
};

// "1 hour", "45 min", "1 h 30 min": how early an early ring is, in words.
const earlyLabel = (minutes) => {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  if (!rest) return `${hours} hour${hours === 1 ? '' : 's'}`;
  return `${hours} h ${rest} min`;
};

/**
 * When the early ring of a reminder is due, or null when there is none to
 * set: no `earlyMinutes`, or that moment has already gone by. A weekly one
 * always has a next turn, a week on.
 */
const earlyTimeFor = (reminder, now = new Date()) => {
  if (!reminder.earlyMinutes) return null;
  const early = reminder.earlyMinutes * 60 * 1000;
  let main = reminder.remindAt;
  if (main.getTime() - early <= now.getTime()) {
    if (!repeatKind(reminder)) return null;
    for (let i = 0; i < 400 && main.getTime() - early <= now.getTime(); i += 1) main = oneTurnOn(reminder, main);
  }
  return new Date(main.getTime() - early);
};

/**
 * "Also ring 1 hour before". The early ring is kept as a second reminder that
 * copies the main one and points back at it through `earlyOf`: phones already
 * know how to set, move and drop an alarm per reminder, so nothing new is
 * needed on them. Called after every change to the main reminder, this makes
 * the copy match it again, or removes it when it is no longer wanted.
 */
const syncEarly = async (parent) => {
  const child = await Reminder.findOne({ earlyOf: parent._id }).populate(WITH);
  const at = earlyTimeFor(parent);
  if (!at) {
    if (child) {
      await child.deleteOne();
      reminderSync.remove(audienceOf(child), child._id);
    }
    return null;
  }

  const early = child ?? new Reminder({ earlyOf: parent._id, createdBy: creatorId(parent) });
  const before = child ? ringersOf(child) : [];
  const moved = !child || child.remindAt.getTime() !== at.getTime();
  early.set({
    group: parent.group ? idOf(parent.group) : null,
    title: parent.title,
    subtitle: `In ${earlyLabel(parent.earlyMinutes)}`,
    scope: parent.scope,
    audience: parent.audience,
    assignees: parent.assignees,
    repeat: repeatKind(parent),
    repeatWeekly: repeatKind(parent) === 'weekly',
    tz: parent.tz,
    icon: parent.icon,
    task: parent.task,
    enabled: parent.enabled,
    mutedBy: parent.mutedBy,
  });
  if (moved) {
    early.remindAt = at;
    // A new time is a new alarm, as for any reminder.
    early.armedBy = [];
    early.firedAt = null;
  }
  await early.save();
  await early.populate(WITH);

  const ringers = ringersOf(early);
  reminderSync.upsert(ringers, alarmOf(early));
  reminderSync.remove(before.filter((id) => !ringers.includes(id)), early._id);
  return early;
};

// The task's "Make sure it gets done" follows its reminder being set or removed.
const linkTask = async (reminder, alert) => {
  if (!reminder.task || reminder.earlyOf) return;
  const filter = alert
    ? { _id: reminder.task }
    : { _id: reminder.task, 'alert.kind': 'reminder', 'alert.reminderId': reminder._id };
  const changed = await Task.updateOne(filter, { $set: { alert } }, { timestamps: false });
  if (changed.modifiedCount && reminder.group) {
    const groupId = idOf(reminder.group);
    realtime.emitToGroup(groupId, 'task:changed', { groupId, taskId: String(reminder.task), action: 'updated' });
  } else if (changed.modifiedCount) {
    realtime.emitToUser(creatorId(reminder), 'task:changed', {
      groupId: null,
      taskId: String(reminder.task),
      action: 'updated',
    });
  }
};

/**
 * What a request asks about who hears the reminder, as scope and audience
 * together. `audience` is the newer and finer field; an app that only knows
 * `scope` ('group' or 'me') still gets what it asked for.
 */
const wantedAudience = ({ audience, scope }) => {
  if (audience) return { scope: audience === 'me' ? 'me' : 'group', audience };
  if (scope) return { scope, audience: scope === 'me' ? 'me' : 'everyone' };
  return null;
};

// groupId null makes a personal reminder: no group, no chat card, only for its owner.
const createReminder = async (userId, groupId, payload, { tz } = {}) => {
  if (groupId) await groupService.getGroupForMember(groupId, userId);
  assertFuture(payload.remindAt);
  // A personal reminder can be on one of the person's own tasks (spec 3.8).
  const task = payload.task
    ? await Task.findOne(
        groupId ? { _id: payload.task, group: groupId } : { _id: payload.task, group: null, owner: userId }
      )
        .select('assignees')
        .lean()
    : null;
  if (payload.task && !task) {
    throw ApiError.badRequest(groupId ? 'That task is not in this group' : 'That task is not one of yours');
  }
  const repeat = wantedRepeat(payload) ?? null;

  const who = (groupId && wantedAudience(payload)) || { scope: groupId ? 'group' : 'me', audience: 'everyone' };
  if (who.audience === 'assignees' && !task) {
    throw ApiError.badRequest('Only a reminder on a task can be for its assignees');
  }

  const reminder = await Reminder.create({
    group: groupId ?? null,
    title: payload.title,
    subtitle: payload.subtitle,
    remindAt: payload.remindAt,
    scope: who.scope,
    audience: who.audience,
    assignees: task?.assignees ?? [],
    earlyMinutes: payload.earlyMinutes ?? null,
    repeat,
    repeatWeekly: repeat === 'weekly',
    tz: tz ?? null,
    icon: payload.icon,
    task: task?._id ?? null,
    createdBy: userId,
    via: payload.via ?? null,
  });

  await reminder.populate(WITH);
  // Private reminders stay private: no chat card, nobody else is told.
  if (reminder.scope === 'group') await announce(reminder, userId, { exceptIds: payload.notifySeparately ?? [] });

  reminderSync.upsert(ringersOf(reminder), alarmOf(reminder));
  await syncEarly(reminder);
  await linkTask(reminder, { kind: 'reminder', reminderId: reminder._id });
  broadcast(reminder);
  return present(reminder, userId);
};

const getReminderFor = async (reminderId, userId) => {
  const reminder = await Reminder.findById(reminderId).populate(WITH);
  if (!reminder) throw ApiError.notFound('Reminder not found');
  if (reminder.scope === 'me') {
    // Someone else's private reminder does not exist for the asker (spec 3).
    if (!sameId(creatorId(reminder), userId)) throw ApiError.notFound('Reminder not found');
  } else if (!has(reminder.group?.members, userId)) {
    throw ApiError.forbidden('You are not a member of this group');
  }
  return reminder;
};

const updateReminder = async (reminderId, userId, payload, { tz } = {}) => {
  const reminder = await getReminderFor(reminderId, userId);
  if (reminder.earlyOf) {
    throw new ApiError(400, 'This is the early ring of another reminder. Change that one instead.', {
      code: 'EARLY_RING',
    });
  }
  const before = { scope: reminder.scope, ringers: ringersOf(reminder) };

  // A one-off that already rang and is now made to repeat has turns still to
  // come: the sweep must pick it up again to move it on.
  const repeat = wantedRepeat(payload, repeatKind(reminder));
  if (repeat !== undefined) {
    if (repeat && !repeatKind(reminder)) reminder.firedAt = null;
    setRepeat(reminder, repeat);
  }
  if (tz) reminder.tz = tz;

  for (const field of ['title', 'subtitle', 'icon', 'enabled', 'earlyMinutes']) {
    if (payload[field] !== undefined) reminder[field] = payload[field];
  }

  if (payload.remindAt !== undefined && payload.remindAt.getTime() !== reminder.remindAt.getTime()) {
    assertFuture(payload.remindAt);
    reminder.remindAt = payload.remindAt;
    // A new time is a new alarm: no phone has it yet and the sweep has not seen it.
    reminder.armedBy = [];
    reminder.firedAt = null;
  }

  const who = wantedAudience(payload);
  // An app that only knows `scope` and sends back 'group' for a reminder that
  // is for the assignees is not asking to change it.
  const sameAudience =
    who && who.scope === reminder.scope && (!payload.audience || who.audience === audienceKind(reminder));
  if (who && !sameAudience) {
    if (!sameId(creatorId(reminder), userId)) {
      throw ApiError.forbidden('Only the reminder creator can change who it is for');
    }
    if (!reminder.group) throw ApiError.badRequest('A personal reminder is only for you');
    if (who.audience === 'assignees' && !reminder.task) {
      throw ApiError.badRequest('Only a reminder on a task can be for its assignees');
    }
    reminder.scope = who.scope;
    reminder.audience = who.audience;
  }

  // Only ever the asker's own switch.
  if (payload.muted !== undefined) {
    reminder.mutedBy = reminder.mutedBy.filter((id) => !sameId(id, userId));
    if (payload.muted) reminder.mutedBy.push(userId);
  }

  await reminder.save();

  const scopeChanged = before.scope !== reminder.scope;
  if (scopeChanged) {
    if (reminder.scope === 'group') await announce(reminder, userId);
    else await messageService.deleteForEntity('reminder', reminder._id);
  }

  const ringers = ringersOf(reminder);
  if (Object.keys(payload).every((key) => key === 'muted')) {
    // Someone's own switch concerns only their own phones.
    if (ringers.includes(String(userId))) reminderSync.upsert([userId], alarmOf(reminder));
    else reminderSync.remove([userId], reminder._id);
  } else {
    reminderSync.upsert(ringers, alarmOf(reminder));
    reminderSync.remove(before.ringers.filter((id) => !ringers.includes(id)), reminder._id);
  }
  // The early ring follows: its time, who it is for, on or off, muted or not.
  await syncEarly(reminder);
  broadcast(reminder, { toGroup: scopeChanged || reminder.scope === 'group' });

  return present(reminder, userId);
};

/**
 * A repeating task came back (task.service nextOfRepeating): its reminder
 * comes along for the new task, at `remindAt`. Set quietly: the chat already
 * knows about this reminder, and nobody needs telling twice.
 */
const copyForTask = async (reminder, task, remindAt) => {
  const copy = await Reminder.create({
    group: reminder.group ? idOf(reminder.group) : null,
    title: reminder.title,
    subtitle: reminder.subtitle,
    remindAt,
    scope: reminder.scope,
    audience: reminder.audience,
    assignees: (task.assignees ?? []).map((user) => user?._id ?? user),
    earlyMinutes: reminder.earlyMinutes ?? null,
    repeat: null,
    repeatWeekly: false,
    tz: reminder.tz ?? null,
    icon: reminder.icon,
    task: task._id,
    createdBy: creatorId(reminder),
  });
  await copy.populate(WITH);
  reminderSync.upsert(ringersOf(copy), alarmOf(copy));
  await syncEarly(copy);
  await linkTask(copy, { kind: 'reminder', reminderId: copy._id });
  broadcast(copy);
  return copy;
};

const removeEverywhere = async (reminder) => {
  await messageService.deleteForEntity('reminder', reminder._id);
  await reminder.deleteOne();
  reminderSync.remove(audienceOf(reminder), reminder._id);
  if (reminder.earlyOf) {
    // Only the early ring was removed: the main reminder stops asking for one.
    await Reminder.updateOne({ _id: reminder.earlyOf }, { $set: { earlyMinutes: null } }, { timestamps: false });
  } else {
    reminder.earlyMinutes = null;
    await syncEarly(reminder);
    await linkTask(reminder, null);
  }
  broadcast(reminder);
};

const deleteReminder = async (reminderId, userId) => {
  const reminder = await getReminderFor(reminderId, userId);
  const isAdmin = reminder.group && isGroupAdmin(reminder.group, userId);
  // Admins too: otherwise a shared reminder outlives a creator who left.
  if (!sameId(creatorId(reminder), userId) && !isAdmin) {
    throw ApiError.forbidden('Only the reminder creator can delete it');
  }
  await removeEverywhere(reminder);
};

// A deleted task takes its reminders with it, off the phones as well.
const removeForTask = async (taskId) => {
  // The main ones: each takes its early ring along.
  const reminders = await Reminder.find({ task: taskId, earlyOf: null }).populate(WITH);
  for (const reminder of reminders) await removeEverywhere(reminder);
};

/**
 * The task was marked done: its reminders are switched off for everybody, so
 * nothing rings for work that is finished. They stay listed, switched off,
 * and can be switched on again by hand if the task is reopened.
 */
const disableForTask = async (taskId) => {
  const reminders = await Reminder.find({ task: taskId, earlyOf: null, enabled: true }).populate(WITH);
  for (const reminder of reminders) {
    const ringers = ringersOf(reminder);
    reminder.enabled = false;
    await reminder.save();
    reminderSync.remove(ringers, reminder._id);
    await syncEarly(reminder);
    broadcast(reminder);
  }
};

/**
 * The task's assignees changed. Its reminders remember them, and one that is
 * for "the assignees" moves to the new people's phones and off the old ones'.
 */
const syncForTask = async (task) => {
  const reminders = await Reminder.find({ task: task._id, earlyOf: null }).populate(WITH);
  for (const reminder of reminders) {
    const before = ringersOf(reminder);
    reminder.assignees = (task.assignees ?? []).map((user) => user?._id ?? user);
    await reminder.save();
    if (audienceKind(reminder) === 'assignees') {
      const ringers = ringersOf(reminder);
      reminderSync.upsert(ringers, alarmOf(reminder));
      reminderSync.remove(before.filter((id) => !ringers.includes(id)), reminder._id);
      broadcast(reminder);
    }
    await syncEarly(reminder);
  }
};

/**
 * Someone left a group or was removed from it. Their private reminders about
 * it go with them, the shared ones forget them, and their phone is told to
 * read its list again so it stops ringing for that group.
 */
const forgetMember = async (groupId, userId) => {
  const own = await Reminder.find({ group: groupId, scope: 'me', createdBy: userId }).distinct('_id');
  if (own.length) {
    await messageService.deleteForEntity('reminder', { $in: own });
    await Reminder.deleteMany({ _id: { $in: own } });
  }
  await Reminder.updateMany(
    { group: groupId },
    { $pull: { mutedBy: userId, armedBy: userId, assignees: userId } },
    { timestamps: false }
  );
  reminderSync.refresh([userId]);
};

/**
 * A phone reporting which alarms it has set. Limited to reminders the person
 * can see, so an id picked up elsewhere changes nothing.
 */
const markArmed = async (userId, reminderIds) => {
  if (!reminderIds.length) return;
  await Reminder.updateMany(
    { $and: [{ _id: { $in: reminderIds } }, await visibleTo(userId)] },
    { $addToSet: { armedBy: userId } },
    { timestamps: false }
  );
};

module.exports = {
  listReminders,
  listMine,
  createReminder,
  updateReminder,
  deleteReminder,
  removeForTask,
  disableForTask,
  copyForTask,
  syncForTask,
  forgetMember,
  markArmed,
  // For the sweep and the tests.
  WITH,
  repeatKind,
  wantedRepeat,
  oneTurnOn,
  audienceKind,
  audienceOf,
  wantedAudience,
  earlyLabel,
  earlyTimeFor,
  ringsFor,
  ringersOf,
  alarmOf,
  present,
  repeatUntilFor,
};
