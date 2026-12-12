const mongoose = require('mongoose');
// Native bcrypt: hashing runs on libuv's thread pool, so a sign-in does not
// hold up every other request while it works. Reads the $2a$ hashes the old
// pure-JS bcryptjs wrote, so existing passwords keep working.
const bcrypt = require('bcrypt');
const { phoneKey } = require('../utils/contactKeys');
const { CURRENCIES } = require('../utils/money');
const { ROLES, ROLE_LIST, ACCESS_LEVEL_LIST } = require('../config/permissions');

const otpSchema = new mongoose.Schema(
  {
    hash: String,
    purpose: { type: String, enum: ['verify-email', 'reset-password'] },
    expiresAt: Date,
    attempts: { type: Number, default: 0 }, // wrong guesses against this code
    lastSentAt: Date,
    // Codes sent in the current hour, to stop the app being used to flood an inbox.
    windowStart: Date,
    sentInWindow: { type: Number, default: 0 },
    // True when this code was shown in the app (test mode, see auth.service)
    // rather than emailed: entering it proves nothing about the inbox.
    shown: Boolean,
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },
    // Every account made by email, Google or Apple has one. An account made
    // by phone number (POST /auth/phone) has none until somebody adds one, so
    // it is optional; it stays unique among the accounts that have one (the
    // index below, migrations/phoneLogin.js).
    email: {
      type: String,
      lowercase: true,
      trim: true,
    },
    // Accounts created through Google Sign-In have no password; everyone else
    // must set one. `googleId` is Google's permanent id for the account (the
    // ID token's `sub`), so the link survives the person changing their email.
    // An account made by phone number has none either: the SMS is the proof.
    password: {
      type: String,
      minlength: 8,
      select: false,
      required: function requirePassword() {
        return !this.googleId && !this.appleId && !this.verifiedPhone;
      },
    },
    googleId: { type: String, unique: true, sparse: true },
    // Sign in with Apple: Apple's permanent id for the person (the identity
    // token's `sub`). Like a Google account, it has no password.
    appleId: { type: String, unique: true, sparse: true },
    // Apple's refresh token, sealed (integrations/vault), kept only so Apple
    // can be told to forget the sign-in when the account is deleted
    // (services/appleRevoke.service.js).
    appleRefreshToken: { type: String, select: false },
    avatar: { type: String, default: null },
    // Where a photo the person uploaded is stored (services/avatar.service.js),
    // so it can be deleted when replaced. Null for a Google picture or none.
    avatarFile: {
      type: new mongoose.Schema({ key: String, provider: String }, { _id: false }),
      default: null,
      select: false,
    },
    // Filled in on the Complete Profile screen right after sign-up. Username
    // is stored lowercase so "Jane" and "jane" can't both exist; sparse so the
    // accounts that haven't picked one yet don't clash on null. Phone is
    // private: none of the member/sender field lists hand it to other users.
    username: {
      type: String,
      unique: true,
      sparse: true,
      lowercase: true,
      trim: true,
      minlength: 3,
      maxlength: 20,
    },
    phone: { type: String, trim: true, maxlength: 20 },
    // ₹, $, € or £ for this person's amounts (12 Dec 2026). Not set for
    // accounts from before it: the app sends the phone's own on next open.
    currency: { type: String, enum: CURRENCIES },
    // The phone number as contacts are matched against it: its last ten
    // digits (utils/contactKeys). Kept in step with `phone` on every save;
    // never sent to anyone.
    phoneKey: { type: String, index: true, sparse: true },
    // The number this person signs in with: one Firebase confirmed by SMS
    // (POST /auth/phone, or /auth/phone/link for an existing account), always
    // "+<country code><number>". Separate from `phone` on purpose: `phone` is
    // what the person typed in their profile and was never checked, so it is
    // never used to find an account, and editing it in Edit Profile cannot
    // lock anybody out. Unique: one number, one account.
    verifiedPhone: { type: String, trim: true },
    phoneVerifiedAt: { type: Date },
    // True for an account made by phone number before the person has given a
    // name; the account carries a stand-in name until then. The app shows
    // Complete Profile with an empty name box while this is set
    // (CompleteProfileScreen). Cleared by the first name saved (auth.service).
    namePending: { type: Boolean },
    bio: { type: String, trim: true, maxlength: 160, default: '' },
    // Personal invite code shown on the Invite Friends screen, e.g. SPLIX-ALEX-482.
    // Created the first time it is asked for; sparse so users without one don't clash.
    inviteCode: { type: String, unique: true, sparse: true },
    // Presence: when this user's last live connection closed. "Online" itself
    // is never stored — it's derived from open sockets (see realtime/socket.js).
    lastSeenAt: { type: Date, default: null },
    // Expo push tokens, one per device this user is logged in on.
    pushTokens: { type: [String], default: [], select: false },
    // Those of pushTokens whose phone stacks chat messages itself (an Android
    // build with ChatNotifications): chat pushes reach them data-only, since a
    // push with a title is shown by Android without the app ever seeing it.
    chatStackTokens: { type: [String], default: [], select: false },
    // iPhones that ring for group calls with the iPhone call screen: one
    // PushKit (VoIP) token per phone, sent straight to Apple
    // (services/voipPush.service.js). `pushToken` is the same phone's Expo
    // token, which then gets no call pushes through Expo. `environment` is
    // where Apple took the token (sandbox for builds run from Xcode), once known.
    voipTokens: {
      type: [
        {
          _id: false,
          token: { type: String, required: true },
          pushToken: { type: String },
          environment: { type: String, enum: ['production', 'sandbox'] },
        },
      ],
      default: [],
      select: false,
    },
    // False until the person enters the code emailed to them. Accounts from
    // before verification existed have no value here and count as verified, so
    // always test with `=== false`, never with a plain falsy check. No default
    // on purpose: Mongoose applies defaults when loading old documents, which
    // would turn every existing account into an unverified one.
    emailVerified: { type: Boolean },
    // True when the address was "verified" with a code the app showed on
    // screen (test mode) instead of one read from the inbox. Such an account
    // counts as verified for signing in, but not as proof of who owns the
    // address: Google sign-in treats it like an unverified one (auth.service).
    // Cleared once the inbox is proven (an emailed reset code, or Google).
    emailUnproven: { type: Boolean },
    // Sign-in tokens issued before this moment no longer open a session
    // (middleware/auth.js, middleware/adminAuth.js, realtime/socket.js). Set
    // whenever the password changes or is removed, so a reset or an admin's
    // password change signs out every other device.
    sessionsResetAt: { type: Date },
    // The one-time code currently emailed to this person, if any. Only its hash
    // is kept. One slot serves both purposes: asking for a new code of either
    // kind replaces the old one.
    otp: { type: otpSchema, select: false, default: undefined },

    // --- Admin panel -------------------------------------------------------
    // Everyone signing up through the mobile app is a plain `user`. Admin
    // accounts are only ever made from the admin panel or the seed script.
    role: { type: String, enum: ROLE_LIST, default: ROLES.USER, index: true },
    // Per-module access, for `admin` accounts only: `super_admin` bypasses it
    // and `user` never has entries. A Map so modules can be added without a
    // migration — the keys are src/config/permissions.js MODULE_LIST.
    // No default: mobile accounts stay free of an empty Map they never use.
    permissions: {
      type: Map,
      of: { type: String, enum: ACCESS_LEVEL_LIST },
      default: undefined,
    },
    // False suspends an account: it keeps its groups and expenses but can no
    // longer sign in. Unlike `emailVerified` above, a default is safe here —
    // Mongoose applying `true` to documents written before this field existed
    // is exactly right, since those accounts were never suspended.
    isActive: { type: Boolean, default: true },
    // Set when the person deleted their account (DELETE /users/me). The row
    // stays, emptied, as "Deleted user": shared expenses and payments still
    // point at it, so everybody else's balances stay right.
    deletedAt: { type: Date },
    // Last successful sign-in, shown in the admin user list.
    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// Unique among accounts that have the field at all. A plain unique index
// counts every account without an email as the same "missing" value, so a
// second phone-only account could never be made. Both are built by
// migrations/phoneLogin.js on start-up, which first removes the old,
// all-accounts email index that live databases still have.
userSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: 'string' } } }
);
userSchema.index(
  { verifiedPhone: 1 },
  { unique: true, partialFilterExpression: { verifiedPhone: { $type: 'string' } } }
);

// Lookups by device token (services/push.service.js, voipPush.service.js).
// Every app start registers its token and first takes it off any other
// account, and without these that read every user in the database.
userSchema.index({ pushTokens: 1 });
userSchema.index({ chatStackTokens: 1 });
userSchema.index({ 'voipTokens.token': 1 });
userSchema.index({ 'voipTokens.pushToken': 1 });

userSchema.pre('save', function keepPhoneKey(next) {
  if (this.isModified('phone')) this.phoneKey = phoneKey(this.phone) ?? undefined;
  next();
});

userSchema.pre('save', async function hashPassword(next) {
  if (!this.isModified('password')) return next();
  // An existing account whose password changed, or was removed: every session
  // signed in before now ends. A brand-new account has none to end.
  if (!this.isNew) this.sessionsResetAt = new Date();
  // Removed (an unproven account taken over by Google sign-in): nothing to hash.
  if (this.password) this.password = await bcrypt.hash(this.password, 12);
  return next();
});

userSchema.methods.comparePassword = function comparePassword(candidate) {
  // Google-only accounts have no password to compare against.
  if (!this.password) return Promise.resolve(false);
  return bcrypt.compare(candidate, this.password);
};

userSchema.methods.toJSON = function toJSON() {
  const obj = this.toObject({ flattenMaps: true });
  delete obj.password;
  delete obj.otp;
  delete obj.emailUnproven;
  delete obj.sessionsResetAt;
  delete obj.phoneKey;
  delete obj.namePending;
  delete obj.appleRefreshToken;
  // Null rather than missing for an account made by phone number, so the app
  // can tell "no email" from "not loaded". Only when the field was loaded: a
  // group member shown with just a name and a picture gets no extra keys.
  if (this.isSelected('email')) obj.email = obj.email ?? null;
  if (this.isSelected('verifiedPhone')) obj.verifiedPhone = obj.verifiedPhone ?? null;
  // Null until the app has sent one, so it knows to send the phone's.
  if (this.isSelected('currency')) obj.currency = obj.currency ?? null;
  // An account made by phone number, still on its stand-in name.
  if (this.isSelected('namePending')) obj.needsName = this.namePending === true;
  // Older accounts have no flag and are treated as verified everywhere.
  obj.emailVerified = obj.emailVerified !== false;
  // True once there is a username. The phone number is optional (the app
  // makes a username by itself after sign-up; a number can be added later in
  // Edit Profile), so it no longer counts.
  obj.profileComplete = Boolean(obj.username);
  return obj;
};

module.exports = mongoose.model('User', userSchema);
