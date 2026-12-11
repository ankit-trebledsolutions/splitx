const mongoose = require('mongoose');
const Message = require('../models/Message');
const Group = require('../models/Group');
const Photo = require('../models/Photo');
const Reminder = require('../models/Reminder');
const ApiError = require('../utils/ApiError');
const { isGroupAdmin } = require('../utils/groupAdmins');
const groupService = require('./group.service');
const storedFileService = require('./storedFile.service');
const faceScanWorker = require('./faceScan.worker');
const pushService = require('./push.service');
const chatActionToken = require('../utils/chatActionToken');
const receipts = require('./messageReceipts.service');
const linkPreview = require('./linkPreview.service');
const { previewLinkOf } = require('../utils/links');
// Called as realtime.emitToGroup(...), never destructured, so tests can swap the function.
const realtime = require('../realtime/socket');

// Other people as every member may see them (Rishi's privacy brief, Dec 2026):
// name and photo, never their email or phone number.
const SENDER_FIELDS = 'name avatar';

// Every activity card in the chat is a Message with a populated entity.
const POPULATE = [
  { path: 'sender', select: SENDER_FIELDS },
  {
    path: 'expense',
    populate: [
      { path: 'paidBy', select: SENDER_FIELDS },
      { path: 'splits.user', select: SENDER_FIELDS },
    ],
  },
  {
    path: 'task',
    populate: [
      { path: 'assignees', select: SENDER_FIELDS },
      { path: 'source.user', select: SENDER_FIELDS },
    ],
  },
  // A task card's assignees as they were when it was posted.
  { path: 'assignees', select: SENDER_FIELDS },
  // Without who muted it or has the alarm set: that is per member, not for the chat.
  { path: 'reminder', select: '-mutedBy -armedBy' },
  { path: 'stay', populate: { path: 'bookedBy', select: SENDER_FIELDS } },
  // Without who bookmarked it: that is each member's own list.
  { path: 'attraction', select: '-savedBy' },
  // Just enough of each photo or video to draw the card's tiles.
  { path: 'photos', select: 'imageUrl thumbUrl mediaType durationMs emoji color caption createdAt' },
  // Who reacted, by name, for the reactions sheet.
  { path: 'reactions.user', select: 'name avatar' },
  // Just enough of the quoted message to draw the reply preview.
  {
    path: 'replyTo',
    select: 'sender type text attachment.name attachment.durationMs deletedAt',
    populate: { path: 'sender', select: SENDER_FIELDS },
  },
];

// What people write themselves, as opposed to system lines and activity cards.
// Only these can be replied to or deleted.
const USER_TYPES = ['text', 'image', 'audio', 'file'];

/**
 * A private ("Just me") reminder gets no chat card. Ones made before that was
 * the rule did get one, so those cards are left out for everyone but their
 * owner. Done in the query rather than afterwards: the app takes a short page
 * to mean it has reached the start of the chat.
 */
const hiddenReminderIds = (groupId, userId) =>
  Reminder.find({ group: groupId, scope: 'me', createdBy: { $ne: userId } }).distinct('_id');

/**
 * `before` pages backwards through history; `after` returns only what arrived
 * since a given time, so the app can catch up after a dropped connection
 * without re-downloading the whole conversation.
 */
const listMessages = async (groupId, userId, { limit = 100, before, after } = {}) => {
  await groupService.getGroupForMember(groupId, userId);
  // On this phone now: two grey ticks for whoever sent them.
  await receipts.deliverGroup(userId, groupId);

  const query = { group: groupId };
  if (before || after) {
    query.createdAt = {};
    if (before) query.createdAt.$lt = new Date(before);
    if (after) query.createdAt.$gt = new Date(after);
  }
  const cap = Math.min(limit, 200);

  const hidden = await hiddenReminderIds(groupId, userId);
  if (hidden.length) query.reminder = { $nin: hidden };

  if (after) {
    // Catch-up: oldest-first, everything newer than the client's last message.
    return Message.find(query).sort({ createdAt: 1 }).limit(cap).populate(POPULATE);
  }

  // Newest-first for the limit, then flipped so the client renders oldest-first.
  const messages = await Message.find(query).sort({ createdAt: -1 }).limit(cap).populate(POPULATE);
  return messages.reverse();
};

// Push a freshly created message to everyone with the group open. The HTTP
// caller still receives it in the response, so the sender never waits on this.
const publish = (groupId, message) => {
  realtime.emitToGroup(groupId, 'message:new', { message });
  return message;
};

// A card already in the feed changed (a gallery card gained or lost a photo):
// open chats swap it for this copy.
const publishUpdate = (message) => {
  realtime.emitToGroup(String(message.group), 'message:updated', { message });
  return message;
};

// What a notification says for a message without words.
const SNIPPETS = { image: '\u{1F4F7} Photo', audio: '\u{1F3A4} Voice message', file: '\u{1F4CE} File' };
const EMOJI = { image: '\u{1F4F7}', video: '\u{1F3A5}', audio: '\u{1F3A4}', file: '\u{1F4CE}' };

// What kind of message it is, for a phone that stacks a chat's notifications:
// it folds photos (or videos) sent one after another into "3 photos".
const kindOf = (message) => {
  if (message.type === 'file' && /^video\//.test(message.attachment?.mimeType ?? '')) return 'video';
  return ['image', 'audio', 'file'].includes(message.type) ? message.type : 'text';
};

const snippetOf = (message) => {
  const text = (message.text ?? '').trim();
  if (text) return text.length > 160 ? `${text.slice(0, 157)}...` : text;
  if (kindOf(message) === 'video') return '\u{1F3A5} Video';
  return SNIPPETS[message.type] ?? 'New message';
};

// One line of a stacked notification: the words, with the file's emoji in
// front when the message carries a file and a caption.
const lineOf = (message) => {
  const snippet = snippetOf(message);
  const kind = kindOf(message);
  const hasWords = Boolean((message.text ?? '').trim());
  return kind !== 'text' && hasWords ? `${EMOJI[kind]} ${snippet}` : snippet;
};

/**
 * What every chat push carries besides its title and body, so an Android phone
 * can stack a chat's messages into one notification (sender, line, kind, time)
 * and act on its buttons while the app is closed (actionToken, added per
 * person: a key for this one chat; see utils/chatActionToken.js). Those phones
 * are sent it data-only (push.service sendToEachUser, `stackable`); iPhones
 * and older Android builds get the usual titled push and ignore these fields.
 */
const stackFields = (kind, target, message) => ({
  chatKey: chatActionToken.chatKey(kind, target),
  messageId: String(message._id),
  senderId: String(message.sender?._id ?? message.sender ?? ''),
  senderName: message.sender?.name ?? 'Someone',
  kind: kindOf(message),
  line: lineOf(message),
  sentAt: new Date(message.createdAt ?? Date.now()).toISOString(),
});

/**
 * Tells the group's other members about a new chat message, as a push with
 * "Reply", "Mark as read" and "Mute" on it. Not those who muted the group, and
 * not anyone with this chat on screen right now. Not awaited by the sender,
 * and never throws: a push that fails must not fail the message.
 */
const notifyChat = (group, message) => {
  try {
    const senderId = String(message.sender?._id ?? message.sender);
    const muted = new Set((group.mutedBy ?? []).map(String));
    const to = group.members
      .map((member) => String(member._id ?? member))
      .filter((id) => id !== senderId && !muted.has(id) && !realtime.isViewingGroup(id, group._id));
    if (!to.length) return;
    const groupId = String(group._id);
    const data = { type: 'chat', groupId, groupName: group.name, ...stackFields('chat', groupId, message) };
    pushService.sendToEachUser(to, (userId) => ({
      title: group.name,
      body: `${message.sender?.name ?? 'Someone'}: ${snippetOf(message)}`,
      data: { ...data, actionToken: chatActionToken.sign(userId, 'chat', groupId) },
      categoryId: 'chat-message',
    }), { stackable: true });
  } catch (err) {
    console.error('[chat] notification not sent:', err.message);
  }
};

/**
 * "Mark as read": everything in the group's chat up to now counts as read by
 * this person, blue ticks included. Resolves to how many messages that changed.
 */
const markRead = async (userId, groupId) => {
  await groupService.getGroupForMember(groupId, userId);
  const result = await Message.updateMany(
    { group: groupId, readBy: { $ne: userId } },
    { $addToSet: { readBy: userId } }
  );
  await receipts.readGroup(userId, groupId);
  return { marked: result.modifiedCount ?? 0 };
};

/**
 * A notification for this group's chat reached the person's phone (Android
 * says so when it shows one): two grey ticks for what was waiting for them.
 */
const markDelivered = async (userId, groupId) => {
  await groupService.getGroupForMember(groupId, userId);
  return { delivered: await receipts.deliverGroup(userId, groupId) };
};

/**
 * The card under a message with a link, fetched after it is sent so sending
 * never waits on someone else's website. Open chats get the message again
 * with its card. A link whose page gives nothing is saved without one, so the
 * app does not ask again. Never throws.
 */
const attachLinkPreview = async (message) => {
  try {
    const url = previewLinkOf(message.text);
    if (!url) return;
    let card = null;
    try {
      card = await linkPreview.getPreview(url);
    } catch (err) {
      // Busy: left without a card, so the app asks for one later itself.
      if (err.code === 'LINK_PREVIEW_BUSY') return;
      card = null;
    }
    const updated = await Message.findOneAndUpdate(
      { _id: message._id, deletedAt: null },
      { $set: { linkPreview: card ?? { url } } },
      { new: true }
    ).populate(POPULATE);
    if (updated && card) publishUpdate(updated);
  } catch (err) {
    console.error('[chat] link preview not added:', err.message);
  }
};

// A reply must quote a person's message from this same group.
/**
 * Admin controls: while an admin has turned the chat off, only admins can send
 * (text, GIFs, photos, files, voice notes, replies). System lines and activity
 * cards still post, and reactions are still allowed.
 */
const assertMaySend = (group, userId) => {
  if (group?.chatLocked && !isGroupAdmin(group, userId)) {
    throw new ApiError(403, 'Only admins can send messages in this group.', { code: 'CHAT_LOCKED' });
  }
};

const resolveReplyTo = async (groupId, replyToId) => {
  if (!replyToId) return null;
  const original = await Message.exists({ _id: replyToId, group: groupId, type: { $in: USER_TYPES } });
  if (!original) throw ApiError.badRequest('The message you are replying to no longer exists');
  return replyToId;
};

const sendMessage = async (userId, groupId, text, replyToId) => {
  const group = await groupService.getGroupForMember(groupId, userId);
  assertMaySend(group, userId);
  const message = await Message.create({
    group: groupId,
    sender: userId,
    type: 'text',
    text,
    replyTo: await resolveReplyTo(groupId, replyToId),
    readBy: [userId],
    ...receipts.initialFields(groupId, group.members, userId),
  });
  await message.populate(POPULATE);
  notifyChat(group, message);
  publish(groupId, message);
  // Not awaited: the card follows a moment later (see attachLinkPreview).
  attachLinkPreview(message);
  return message;
};

// Photos show inline and audio gets a player; everything else is a download.
const attachmentType = (mimeType = '') => {
  if (/^image\//.test(mimeType)) return 'image';
  if (/^audio\//.test(mimeType)) return 'audio';
  return 'file';
};

/**
 * A chat message carrying an already-stored file (see the controller, which
 * does the upload). `attachment` is the storage result plus the file's details.
 */
const sendAttachment = async (userId, groupId, { attachment, text = '', replyToId }) => {
  const group = await groupService.getGroupForMember(groupId, userId);
  assertMaySend(group, userId);
  const type = attachmentType(attachment.mimeType);
  const message = await Message.create({
    group: groupId,
    sender: userId,
    type,
    text,
    attachment,
    replyTo: await resolveReplyTo(groupId, replyToId),
    readBy: [userId],
    ...receipts.initialFields(groupId, group.members, userId),
  });

  // Photos shared in the chat also go into the group gallery. Quietly: the chat
  // already shows the photo, so no "added a photo" line or notification.
  if (type === 'image') {
    try {
      await Photo.create({
        group: groupId,
        emoji: '📷',
        imageUrl: attachment.url,
        thumbUrl: attachment.thumbUrl,
        storageProvider: attachment.storageProvider,
        storageKey: attachment.storageKey,
        caption: text.slice(0, 200),
        uploadedBy: userId,
      });
      // A new gallery image waits for the Face Scan worker (the model's default).
      faceScanWorker.kick();
    } catch (err) {
      // The message is sent either way; a missing gallery tile is not worth failing it.
      console.error('[chat] could not add photo to gallery:', err.message);
    }
  }

  await message.populate(POPULATE);
  notifyChat(group, message);
  return publish(groupId, message);
};

/**
 * "Delete for everyone", sender only. The message stays as an empty
 * placeholder (see Message.deletedAt); its file goes unless the gallery still
 * shows it.
 */
const deleteMessage = async (messageId, groupId, userId) => {
  await groupService.getGroupForMember(groupId, userId);
  const message = await Message.findOne({ _id: messageId, group: groupId }).select(
    '+attachment.storageKey'
  );
  if (!message) throw ApiError.notFound('Message not found');
  if (!USER_TYPES.includes(message.type)) throw ApiError.badRequest('This message cannot be deleted');
  if (!message.sender?.equals(userId)) {
    throw ApiError.forbidden('You can only delete your own messages');
  }

  if (!message.deletedAt) {
    const file = message.attachment && {
      url: message.attachment.url,
      key: message.attachment.storageKey,
      provider: message.attachment.storageProvider,
    };
    message.deletedAt = new Date();
    message.text = '';
    message.attachment = null;
    message.reactions = undefined;
    message.linkPreview = undefined;
    await message.save();
    if (file) await storedFileService.removeIfUnused(file);
  }

  await message.populate(POPULATE);
  realtime.emitToGroup(groupId, 'message:deleted', { message });
  return message;
};

/**
 * Internal: drop an activity card into the group chat. Called by the services
 * that create things (expenses, tasks, reminders, stays, attractions, gallery
 * uploads) so anything added anywhere shows up in the chat.
 */
const postActivity = async ({
  groupId,
  senderId,
  type,
  text,
  expense,
  task,
  reminder,
  stay,
  attraction,
  assignees,
  photos,
  batch,
  via,
  meta,
}) => {
  // Cards someone's action posted get ticks like their messages; system lines do not.
  const members = senderId ? (await Group.findById(groupId).select('members').lean())?.members : null;
  const message = await Message.create({
    group: groupId,
    sender: senderId ?? null,
    type,
    text: text ?? '',
    expense: expense ?? null,
    task: task ?? null,
    reminder: reminder ?? null,
    stay: stay ?? null,
    attraction: attraction ?? null,
    // Only cards that use these get them; everything else leaves them out.
    assignees,
    photos,
    batch: batch || undefined,
    via: via ?? null,
    meta: via
      ? meta ?? { kind: type, taskId: task ?? null, reminderId: reminder ?? null, expenseId: expense ?? null }
      : undefined,
    readBy: senderId ? [senderId] : [],
    ...(members ? receipts.initialFields(groupId, members, senderId) : {}),
  });
  return publish(groupId, await message.populate(POPULATE));
};

const postSystem = (groupId, text) =>
  postActivity({ groupId, senderId: null, type: 'system', text });

// A later file from the same upload joins the card its first file posted, as
// long as that was recent: a retry straight after a failed upload still lands
// on that card, while an old batch key never revives a card from long ago.
const BATCH_WINDOW_MS = 30 * 60 * 1000;

/**
 * Shows a new gallery photo or video in the chat. Files picked together share
 * a `batch` key, so ten photos make one card rather than ten. Resolves to
 * `{ message, created }`; `created` is false when the file joined a card.
 */
const addToGalleryCard = async ({ groupId, senderId, photoId, batch }) => {
  if (batch) {
    const card = await Message.findOneAndUpdate(
      {
        group: groupId,
        sender: senderId,
        type: 'gallery',
        batch,
        createdAt: { $gte: new Date(Date.now() - BATCH_WINDOW_MS) },
      },
      { $addToSet: { photos: photoId } },
      { new: true }
    );
    if (card) return { message: publishUpdate(await card.populate(POPULATE)), created: false };
  }
  const message = await postActivity({ groupId, senderId, type: 'gallery', photos: [photoId], batch });
  return { message, created: true };
};

/**
 * Deletes cards and tells every open chat to drop them (`message:removed`),
 * so a card never outlives what it was about on someone's screen.
 */
const removeCards = async (filter) => {
  const removed = await Message.find(filter).select('_id group').lean();
  await Message.deleteMany(filter);
  const byGroup = new Map();
  for (const { _id, group } of removed) {
    const groupId = String(group);
    byGroup.set(groupId, [...(byGroup.get(groupId) ?? []), String(_id)]);
  }
  for (const [groupId, messageIds] of byGroup) {
    realtime.emitToGroup(groupId, 'message:removed', { groupId, messageIds });
  }
};

const deleteForEntity = (field, entityId) => removeCards({ [field]: entityId });

/**
 * The thing a card shows was changed (an expense edited): its cards take the
 * new `text`, when given, and open chats swap them for the new copy.
 */
const refreshForEntity = async (field, entityId, { text } = {}) => {
  const filter = { [field]: entityId };
  if (text !== undefined) await Message.updateMany(filter, { $set: { text } });
  const cards = await Message.find(filter).populate(POPULATE);
  cards.forEach(publishUpdate);
  return cards.length;
};

/**
 * Gallery photos or videos were deleted: they come off the cards that showed
 * them, and a card left with nothing on it goes.
 */
const dropFromGalleryCards = async (photoIds) => {
  if (!photoIds.length) return;
  const cards = await Message.find({ type: 'gallery', photos: { $in: photoIds } }).select('_id');
  if (!cards.length) return;
  const cardIds = cards.map((card) => card._id);
  await Message.updateMany({ _id: { $in: cardIds } }, { $pull: { photos: { $in: photoIds } } });
  await removeCards({ _id: { $in: cardIds }, photos: { $size: 0 } });
  const left = await Message.find({ _id: { $in: cardIds } }).populate(POPULATE);
  left.forEach(publishUpdate);
};

// ---- Reactions -------------------------------------------------------------

// One emoji: a single picture character (with any skin tone, gender or flag
// parts it is made of), nothing else.
const SEGMENTER = new Intl.Segmenter('en', { granularity: 'grapheme' });
const isOneEmoji = (text) => {
  if (typeof text !== 'string' || !text || text.length > 32) return false;
  const parts = [...SEGMENTER.segment(text)];
  return parts.length === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(text);
};

// What a reaction notification quotes.
const reactedTo = (message) => {
  const text = (message.text ?? '').trim();
  if (message.type === 'text' && text) return `"${text.length > 60 ? `${text.slice(0, 57)}...` : text}"`;
  if (kindOf(message) === 'video') return 'your video';
  return { image: 'your photo', audio: 'your voice message', file: 'your file' }[message.type] ?? 'your message';
};

/**
 * Sets (or with `emoji` null, takes away) this person's reaction on a message.
 * One per person, as on WhatsApp: a new one replaces theirs. Open chats get
 * the message again; its sender is told, unless it is theirs or they muted
 * the group or have the chat on screen.
 */
const react = async (userId, groupId, messageId, emoji) => {
  const group = await groupService.getGroupForMember(groupId, userId);
  if (emoji !== null && !isOneEmoji(emoji)) throw ApiError.badRequest('A reaction is one emoji');
  const message = await Message.findOne({ _id: messageId, group: groupId }).select('type deletedAt sender text');
  if (!message) throw ApiError.notFound('Message not found');
  if (!USER_TYPES.includes(message.type) || message.deletedAt) {
    throw ApiError.badRequest('You cannot react to this message');
  }

  // One update, so two quick taps cannot leave two reactions from one person.
  const user = new mongoose.Types.ObjectId(String(userId));
  const others = { $filter: { input: { $ifNull: ['$reactions', []] }, cond: { $ne: ['$$this.user', user] } } };
  await Message.updateOne({ _id: message._id }, [
    { $set: { reactions: emoji ? { $concatArrays: [others, [{ user, emoji: { $literal: emoji }, at: '$$NOW' }]] } : others } },
  ]);

  const updated = await Message.findById(message._id).populate(POPULATE);
  publishUpdate(updated);

  const senderId = message.sender ? String(message.sender) : null;
  if (emoji && senderId && senderId !== String(userId)) {
    const muted = (group.mutedBy ?? []).some((id) => String(id) === senderId);
    if (!muted && !realtime.isViewingGroup(senderId, groupId)) {
      const reactor = group.members.find((m) => String(m._id ?? m) === String(userId));
      pushService.sendToUsers([senderId], {
        title: group.name,
        body: `${reactor?.name ?? 'Someone'} reacted ${emoji} to ${reactedTo(message)}`,
        data: { type: 'chat', groupId: String(groupId), groupName: group.name },
      });
    }
  }
  return updated;
};

// Who has seen one of my messages (see messageReceipts.service infoFor).
const messageInfo = async (userId, groupId, messageId) => {
  await groupService.getGroupForMember(groupId, userId);
  return receipts.infoFor(messageId, groupId, userId);
};

module.exports = {
  assertMaySend,
  listMessages,
  markRead,
  markDelivered,
  react,
  messageInfo,
  attachLinkPreview,
  notifyChat,
  stackFields,
  sendMessage,
  sendAttachment,
  deleteMessage,
  postActivity,
  postSystem,
  addToGalleryCard,
  removeCards,
  deleteForEntity,
  refreshForEntity,
  dropFromGalleryCards,
  POPULATE,
};
