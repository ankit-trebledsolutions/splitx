const mongoose = require('mongoose');

/**
 * The group chat feed. Plain user messages live here alongside activity cards:
 * every expense, task, reminder, stay, attraction and gallery upload made in a
 * group also lands in the chat as a message of the matching type, referencing
 * the entity it was created from. `task_done` is posted when a task is
 * completed and taken away again if it is reopened.
 *
 * `image`, `audio` (voice notes) and `file` messages carry an attachment;
 * their `text` is an optional caption.
 */
const attachmentSchema = new mongoose.Schema(
  {
    url: { type: String, trim: true, maxlength: 2000, required: true },
    // Small square preview for image bubbles; equals url for everything else.
    thumbUrl: { type: String, trim: true, maxlength: 2000, default: '' },
    name: { type: String, trim: true, maxlength: 200, default: '' },
    mimeType: { type: String, trim: true, maxlength: 120, default: '' },
    size: { type: Number, min: 0, default: 0 },
    // Voice notes only: length of the recording, so the bubble can show it
    // before the audio is downloaded.
    durationMs: { type: Number, min: 0, default: 0 },
    // As on Photo: which provider holds the file and its id there, for deletion.
    storageProvider: { type: String, trim: true, maxlength: 20, default: '' },
    storageKey: { type: String, trim: true, maxlength: 500, default: '', select: false },
  },
  { _id: false }
);

const receiptSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, required: true },
  },
  { _id: false }
);

const reactionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    emoji: { type: String, required: true, maxlength: 32 },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

// What a web page says about itself (Open Graph), as services/linkPreview
// read it. `image` is the server's own copy, never the site's address. A
// link whose page gave nothing keeps just `url`, so the app knows not to ask.
const linkPreviewSchema = new mongoose.Schema(
  {
    url: { type: String, maxlength: 2000, required: true },
    kind: { type: String, enum: ['web', 'youtube', 'instagram'], default: 'web' },
    title: { type: String, maxlength: 300, default: '' },
    description: { type: String, maxlength: 500, default: '' },
    siteName: { type: String, maxlength: 100, default: '' },
    image: { type: String, maxlength: 2000, default: '' },
    imageWidth: { type: Number, default: 0 },
    imageHeight: { type: Number, default: 0 },
  },
  { _id: false }
);

const messageSchema = new mongoose.Schema(
  {
    group: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Group',
      required: true,
      index: true,
    },
    // Null for `system` messages ("Alex added Pete W. to Tokyo Getaway").
    sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    type: {
      type: String,
      enum: [
        'text',
        'system',
        'expense',
        'task',
        'task_done',
        'reminder',
        'stay',
        'attraction',
        'gallery',
        'image',
        'audio',
        'file',
      ],
      default: 'text',
    },
    text: { type: String, trim: true, maxlength: 2000, default: '' },
    expense: { type: mongoose.Schema.Types.ObjectId, ref: 'Expense', default: null },
    task: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', default: null },
    reminder: { type: mongoose.Schema.Types.ObjectId, ref: 'Reminder', default: null },
    stay: { type: mongoose.Schema.Types.ObjectId, ref: 'Stay', default: null },
    attraction: { type: mongoose.Schema.Types.ObjectId, ref: 'Attraction', default: null },
    // Task cards: who the task was for when the card was posted, so the card
    // still tells the same story after the task is reassigned. Left out
    // (undefined) on every other message, and on task cards from before it.
    assignees: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], default: undefined },
    // Gallery cards: the photos and videos added in one go. One upload screen's
    // files share a `batch` key, and each later file joins the card the first
    // one posted (see message.service addToGalleryCard).
    photos: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Photo' }], default: undefined },
    batch: { type: String, trim: true, maxlength: 64, default: undefined },
    // Made with Tell Daizo, from the phone or the watch ("Set by Rishi 🎙 from
    // his watch"). Null for everything made on a screen.
    via: { type: String, enum: ['phone', 'watch', null], default: null },
    // On a card made with Tell Daizo: what it made, so the app can open it.
    meta: {
      type: {
        kind: { type: String },
        taskId: { type: mongoose.Schema.Types.ObjectId, default: null },
        reminderId: { type: mongoose.Schema.Types.ObjectId, default: null },
        expenseId: { type: mongoose.Schema.Types.ObjectId, default: null },
      },
      default: undefined,
      _id: false,
    },
    attachment: { type: attachmentSchema, default: null },
    // The message this one answers, shown quoted above it.
    replyTo: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', default: null },
    // "Delete for everyone": the row stays, so the feed keeps its place and
    // replies still have something to point at, but text and attachment are
    // wiped and the app shows "This message was deleted".
    deletedAt: { type: Date, default: null },
    readBy: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    // Ticks, as on WhatsApp (see services/messageReceipts.service.js). The
    // members a message is waiting to reach (`pendingFor`) and to be seen by
    // (`unreadFor`); each person comes off when their phone gets it / they
    // open the chat. Both empty: two blue ticks. Messages from before ticks
    // (Dec 2026) have neither, and the app shows them without colour.
    pendingFor: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], default: undefined },
    unreadFor: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], default: undefined },
    // When each person got it and saw it, for Message info. Never in the feed.
    deliveries: { type: [receiptSchema], default: undefined, select: false },
    reads: { type: [receiptSchema], default: undefined, select: false },
    // One emoji per person, as on WhatsApp.
    reactions: { type: [reactionSchema], default: undefined },
    // The card under a message with a link: filled in a moment after sending.
    linkPreview: { type: linkPreviewSchema, default: undefined },
  },
  { timestamps: true }
);

messageSchema.index({ group: 1, createdAt: 1 });
// Looked up when a file is deleted, to see whether a message still uses it.
messageSchema.index({ 'attachment.url': 1 }, { sparse: true });
// Looked up when a gallery photo is deleted, to take it off its card.
messageSchema.index({ photos: 1 }, { sparse: true });
// "Everything waiting for me": each person comes off these as their phone
// gets a message and as they read it, so the lists only ever shrink.
messageSchema.index({ pendingFor: 1 }, { sparse: true });
messageSchema.index({ unreadFor: 1, group: 1 }, { sparse: true });

// `select: false` only hides storageKey on reads; a just-created document still
// carries it, so strip it from anything that is sent to a client.
messageSchema.set('toJSON', {
  transform(_doc, ret) {
    if (ret.attachment) delete ret.attachment.storageKey;
    // The ticks, worked out once for everyone: 'sent' (one grey), 'delivered'
    // (two grey), 'read' (two blue). Who exactly got or saw it is the
    // sender's to ask (Message info), not something every member is sent.
    if (Array.isArray(ret.pendingFor) && Array.isArray(ret.unreadFor)) {
      ret.receipt = ret.pendingFor.length ? 'sent' : ret.unreadFor.length ? 'delivered' : 'read';
    }
    delete ret.pendingFor;
    delete ret.unreadFor;
    delete ret.readBy;
    delete ret.deliveries;
    delete ret.reads;
    return ret;
  },
});

module.exports = mongoose.model('Message', messageSchema);
