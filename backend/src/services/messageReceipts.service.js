const mongoose = require('mongoose');
const Message = require('../models/Message');
const ApiError = require('../utils/ApiError');
// Called as realtime.x(...), never destructured, so tests can swap the functions.
const realtime = require('../realtime/socket');

/**
 * Ticks on chat messages, as on WhatsApp:
 *
 *   one grey tick    sent: on the server, not yet on every member's phone
 *   two grey ticks   delivered: on every member's phone, not yet seen by all
 *   two blue ticks   read: every member has seen it
 *
 * A message keeps the members it is still waiting on: `pendingFor` (not on
 * their phone yet) and `unreadFor` (not seen yet), both set when it is sent
 * to everyone in the group but the sender. People come off them, never on:
 *
 *   delivered  their app is connected when it is sent, connects later, loads
 *              the chat, or (Android) the phone shows its notification
 *   read       they have the chat on screen when it is sent or open it later
 *              (the app's `chat:open`), or press "Mark as read" on its
 *              notification
 *
 * Members who join later were never waited on; members who leave stop being
 * waited on. When each person got and saw it is kept too (`deliveries`,
 * `reads`) for Message info, which only the sender can open.
 */

const ids = (list) => list.map((id) => String(id?._id ?? id));

// The ticks a message shows; undefined for messages from before ticks.
const receiptOf = (message) => {
  if (!Array.isArray(message.pendingFor) || !Array.isArray(message.unreadFor)) return undefined;
  if (message.pendingFor.length) return 'sent';
  if (message.unreadFor.length) return 'delivered';
  return 'read';
};

/**
 * The receipt fields of a message being sent now to `memberIds` by
 * `senderId`. Members whose app is connected have it at once; those with this
 * chat on screen have seen it.
 */
const initialFields = (groupId, memberIds, senderId) => {
  const others = [...new Set(ids(memberIds))].filter((id) => id !== String(senderId));
  const at = new Date();
  const viewing = new Set(others.filter((id) => realtime.isViewingGroup(id, groupId)));
  const online = new Set(others.filter((id) => viewing.has(id) || realtime.isOnline(id)));
  return {
    pendingFor: others.filter((id) => !online.has(id)),
    unreadFor: others.filter((id) => !viewing.has(id)),
    deliveries: [...online].map((user) => ({ user, at })),
    reads: [...viewing].map((user) => ({ user, at })),
  };
};

// Tells each sender whose messages changed ticks (only the sender sees them).
const announce = (before, after) => {
  const was = new Map(before.map((m) => [String(m._id), receiptOf(m)]));
  const bySender = new Map();
  for (const message of after) {
    const receipt = receiptOf(message);
    if (!message.sender || receipt === undefined || receipt === was.get(String(message._id))) continue;
    const key = `${message.sender}|${message.group}`;
    if (!bySender.has(key)) bySender.set(key, { sender: String(message.sender), groupId: String(message.group), receipts: [] });
    bySender.get(key).receipts.push({ _id: String(message._id), receipt });
  }
  for (const { sender, groupId, receipts } of bySender.values()) {
    realtime.emitToUser(sender, 'message:receipts', { groupId, receipts });
  }
};

const FIELDS = '_id group sender pendingFor unreadFor';

/**
 * Takes `userId` off `field` ('pendingFor' or 'unreadFor') on every message
 * matching `filter`, notes when, and tells the senders whose ticks changed.
 * Resolves to how many messages changed.
 */
const settle = async (userId, filter, field) => {
  const user = new mongoose.Types.ObjectId(String(userId));
  const before = await Message.find({ ...filter, [field]: user }).select(FIELDS).lean();
  if (!before.length) return 0;
  const messageIds = before.map((m) => m._id);
  const at = new Date();
  const record = field === 'pendingFor' ? 'deliveries' : 'reads';
  // `[field]: user` again: a message someone else just settled for this same
  // person is not stamped twice.
  const result = await Message.updateMany(
    { _id: { $in: messageIds }, [field]: user },
    { $pull: { [field]: user }, $push: { [record]: { user, at } } }
  );
  const after = await Message.find({ _id: { $in: messageIds } }).select(FIELDS).lean();
  announce(before, after);
  return result.modifiedCount ?? 0;
};

// Everything waiting for this person, in every group, reached their phone.
const deliverAll = (userId) => settle(userId, {}, 'pendingFor');

// Everything in this group reached their phone (they loaded the chat).
const deliverGroup = (userId, groupId) => settle(userId, { group: groupId }, 'pendingFor');

// They have seen everything in this group's chat. Seen means delivered too.
const readGroup = async (userId, groupId) => {
  await deliverGroup(userId, groupId);
  return settle(userId, { group: groupId }, 'unreadFor');
};

/**
 * Someone left the group (or was removed): their phone is no longer waited
 * on, which may turn ticks blue.
 */
const forgetMember = async (groupId, userId) => {
  const user = new mongoose.Types.ObjectId(String(userId));
  const filter = { group: groupId, $or: [{ pendingFor: user }, { unreadFor: user }] };
  const before = await Message.find(filter).select(FIELDS).lean();
  if (!before.length) return;
  const messageIds = before.map((m) => m._id);
  await Message.updateMany({ _id: { $in: messageIds } }, { $pull: { pendingFor: user, unreadFor: user } });
  const after = await Message.find({ _id: { $in: messageIds } }).select(FIELDS).lean();
  announce(before, after);
};

const person = (entry) => ({
  _id: String(entry.user._id),
  name: entry.user.name,
});

/**
 * Message info, for the sender only: who has seen the message and when, whose
 * phone has it but who has not seen it yet, and whose phone it has not reached.
 */
const infoFor = async (messageId, groupId, userId) => {
  const message = await Message.findOne({ _id: messageId, group: groupId })
    .select('+deliveries +reads')
    .populate([
      { path: 'reads.user', select: 'name avatar' },
      { path: 'deliveries.user', select: 'name avatar' },
      { path: 'pendingFor', select: 'name avatar' },
    ]);
  if (!message) throw ApiError.notFound('Message not found');
  if (!message.sender || !message.sender.equals(userId)) {
    throw ApiError.forbidden('Only the person who sent a message can see who has read it');
  }

  const receipt = receiptOf(message);
  if (receipt === undefined) {
    // Sent before ticks existed: nothing was recorded.
    return { receipt: null, read: [], delivered: [], waiting: [], recorded: false };
  }
  const read = (message.reads ?? []).filter((r) => r.user).sort((a, b) => b.at - a.at);
  const seen = new Set(read.map((r) => String(r.user._id)));
  const delivered = (message.deliveries ?? [])
    .filter((d) => d.user && !seen.has(String(d.user._id)))
    .sort((a, b) => b.at - a.at);
  return {
    receipt,
    read: read.map((r) => ({ user: person(r), at: r.at })),
    delivered: delivered.map((d) => ({ user: person(d), at: d.at })),
    waiting: (message.pendingFor ?? []).filter(Boolean).map((u) => ({ user: { _id: String(u._id), name: u.name } })),
    recorded: true,
  };
};

module.exports = {
  receiptOf,
  initialFields,
  deliverAll,
  deliverGroup,
  readGroup,
  forgetMember,
  infoFor,
};
