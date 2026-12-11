const mongoose = require('mongoose');
const { newInviteCode } = require('../utils/inviteCode');
const { adminIdsOf } = require('../utils/groupAdmins');

// Where a trip is going, as picked from the app's country and state lists
// (services/regions.service.js). The state is optional: a country alone is a
// destination too. Groups made before this existed have only `location`.
const destinationSchema = new mongoose.Schema(
  {
    countryCode: { type: String, required: true, uppercase: true, trim: true, minlength: 2, maxlength: 2 },
    countryName: { type: String, required: true, trim: true, maxlength: 80 },
    stateCode: { type: String, uppercase: true, trim: true, maxlength: 24, default: '' },
    stateName: { type: String, trim: true, maxlength: 120, default: '' },
  },
  { _id: false }
);

// 'other' is what the app calls "Start blank".
const GROUP_TYPES = ['trip', 'home', 'work', 'event', 'family', 'couple', 'study', 'habits', 'other'];
const DEFAULT_LISTS = ['todo'];

const groupSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, trim: true, maxlength: 300, default: '' },
    groupType: {
      type: String,
      enum: GROUP_TYPES,
      default: 'trip',
    },
    // The lists this group's Tasks tab shows as tabs, in order ("grocery",
    // "chore", "bill"...). Free text on purpose: a new kind of list needs a
    // new app, not a new server. Groups made before lists existed have none
    // saved and read as one plain list.
    lists: { type: [String], default: () => [...DEFAULT_LISTS] },
    // Only meaningful for trip groups; null for everything else.
    totalDays: { type: Number, min: 1, max: 365, default: null },
    startDate: { type: Date, default: null },
    // The destination as text ("Rajasthan, India"): what every screen shows,
    // and what the suggestions fall back to for a group with no `destination`.
    location: { type: String, trim: true, maxlength: 120, default: '' },
    destination: { type: destinationSchema, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    // Everyone who runs the group (Dec 2026: more than one admin, like
    // WhatsApp). Starts as the creator. Never empty once filled: the last
    // admin cannot be dismissed. Groups made before it are filled in at
    // start-up (migrations/groupAdmins.js); read it through utils/groupAdmins.
    admins: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    // The first of `admins`, kept for app builds that know only one admin.
    // Groups created before this field existed have none, so read it through
    // `adminId`.
    admin: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    // Members who silenced this group's push notifications.
    mutedBy: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    // Simplify debts: show the group's balances as the fewest payments that
    // settle everyone (utils/debts.js) rather than person by person. One
    // setting for the whole group, which any member can switch.
    simplifyDebts: { type: Boolean, default: false },
    // Admin controls (Group info, Dec 2026). chatLocked: only admins can send
    // messages (system lines and cards still post). callsDisabled: nobody can
    // start a voice or video call; one already running can finish. Both are
    // enforced here, not only in the app, because older builds know neither.
    chatLocked: { type: Boolean, default: false },
    callsDisabled: { type: Boolean, default: false },
    members: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }],
    inviteCode: { type: String, unique: true, index: true },
  },
  { timestamps: true }
);

// "Which groups am I in" runs on nearly every screen and every live connection.
groupSchema.index({ members: 1 });

// The first admin. For "is this person an admin?" use isGroupAdmin: there can
// be several.
groupSchema.virtual('adminId').get(function adminId() {
  return adminIdsOf(this)[0] ?? null;
});

// Clients always get a concrete `admin` and `admins`, even for groups that
// predate the fields.
groupSchema.set('toJSON', {
  transform(_doc, ret) {
    ret.admins = adminIdsOf(ret);
    ret.admin = ret.admin ?? ret.admins[0] ?? ret.createdBy;
    if (!ret.lists?.length) ret.lists = [...DEFAULT_LISTS];
    return ret;
  },
});

// New groups get a 65-bit code; existing groups keep the code they have.
groupSchema.pre('validate', function ensureInviteCode(next) {
  if (!this.inviteCode) {
    this.inviteCode = newInviteCode();
  }
  next();
});

module.exports = mongoose.model('Group', groupSchema);
module.exports.GROUP_TYPES = GROUP_TYPES;
module.exports.DEFAULT_LISTS = DEFAULT_LISTS;
