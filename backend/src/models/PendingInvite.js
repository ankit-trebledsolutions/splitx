const mongoose = require('mongoose');

/**
 * "Riya invited you to Flat 302", remembered for someone who is not on the
 * app yet. A member picks a contact (a phone number or an email address);
 * when a person with that number or address signs up, the app asks for their
 * pending invites and offers to join.
 *
 * The contact is kept only as what is needed to recognise the person later:
 * `phoneKey` (the number's last ten digits, see utils/contactKeys) or the
 * lower-case email. One invite per contact and group; inviting again renews
 * it. They are forgotten after 60 days.
 */
const INVITE_DAYS = 60;

const pendingInviteSchema = new mongoose.Schema(
  {
    group: { type: mongoose.Schema.Types.ObjectId, ref: 'Group', required: true },
    invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    phoneKey: { type: String, default: null },
    email: { type: String, default: null, lowercase: true, trim: true },
    // What the inviter's phone called them. Shown to nobody else.
    name: { type: String, trim: true, maxlength: 80, default: '' },
    status: { type: String, enum: ['pending', 'accepted', 'declined'], default: 'pending' },
    expiresAt: { type: Date, default: () => new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000) },
  },
  { timestamps: true }
);

pendingInviteSchema.index({ phoneKey: 1, status: 1 });
pendingInviteSchema.index({ email: 1, status: 1 });
pendingInviteSchema.index({ group: 1 });
// MongoDB removes them by itself once they are past their date.
pendingInviteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('PendingInvite', pendingInviteSchema);
module.exports.INVITE_DAYS = INVITE_DAYS;
