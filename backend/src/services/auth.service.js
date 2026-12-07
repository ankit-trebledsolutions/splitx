const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { OAuth2Client } = require('google-auth-library');
const appleSignIn = require('./appleSignIn.service');
const env = require('../config/env');
const User = require('../models/User');
const ApiError = require('../utils/ApiError');
const emailService = require('./email.service');
const integrations = require('../integrations/store');
const { assertUsableEmail } = require('../utils/emailCheck');
const realtime = require('../realtime/socket');

// ---- One-time codes ---------------------------------------------------------
const OTP_TTL_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5; // wrong guesses before a code is dead
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const OTP_MAX_PER_HOUR = 5; // codes emailed to one account per hour
const HOUR_MS = 60 * 60 * 1000;

const PURPOSE = { VERIFY: 'verify-email', RESET: 'reset-password' };

const hashOtp = (otp) => crypto.createHash('sha256').update(otp).digest('hex');

// Seconds until another code may be requested; 0 when one can be sent now.
const retryAfterSeconds = (user) => {
  const last = user.otp?.lastSentAt?.getTime();
  if (!last) return 0;
  return Math.max(0, Math.ceil((last + OTP_RESEND_COOLDOWN_MS - Date.now()) / 1000));
};

/**
 * Creates a fresh code for the user, stores its hash and emails it (in test
 * mode a sign-up code is handed back for the app to show instead).
 * Expects `user` loaded with `+otp`. Throws 429 inside the cooldown or once the
 * hourly cap is hit, so nobody can use Splix to flood someone's inbox.
 */
const issueOtp = async (user, purpose) => {
  const wait = retryAfterSeconds(user);
  if (wait > 0) {
    throw new ApiError(429, `Please wait ${wait}s before requesting another code`, {
      code: 'OTP_COOLDOWN',
      data: { retryAfter: wait },
    });
  }

  const now = Date.now();
  const windowOpen = user.otp?.windowStart && now - user.otp.windowStart.getTime() < HOUR_MS;
  const sentInWindow = windowOpen ? user.otp.sentInWindow : 0;
  if (sentInWindow >= OTP_MAX_PER_HOUR) {
    throw new ApiError(429, 'Too many codes requested. Please try again in an hour.', {
      code: 'OTP_LIMIT',
    });
  }

  const previous = user.otp?.toObject();
  const code = String(crypto.randomInt(100000, 1000000));
  // Test mode, until a domain is set up (see below): a sign-up code is shown
  // in the app instead of emailed, so entering it proves nothing about the inbox.
  const shownInApp = purpose === PURPOSE.VERIFY && emailService.usesTestSender();
  user.otp = {
    hash: hashOtp(code),
    purpose,
    expiresAt: new Date(now + OTP_TTL_MINUTES * 60 * 1000),
    attempts: 0,
    lastSentAt: new Date(now),
    windowStart: windowOpen ? user.otp.windowStart : new Date(now),
    sentInWindow: sentInWindow + 1,
    shown: shownInApp || undefined,
  };
  await user.save({ validateBeforeSave: false });

  const result = { sent: true, retryAfter: OTP_RESEND_COOLDOWN_MS / 1000 };

  // Test mode, until a domain is set up: the test sender can't reach people,
  // so a sign-up code goes back to the app, which shows it on the code screen.
  // Never a reset code: shown on screen, it would let anyone set a new
  // password on any account just by typing its email.
  if (shownInApp) {
    console.warn('[email] test mode: the sender is on resend.dev, so a sign-up code was shown in the app instead of emailed');
    return { ...result, devOtp: code };
  }

  try {
    if (purpose === PURPOSE.VERIFY) await emailService.sendVerificationCode(user, code, OTP_TTL_MINUTES);
    else await emailService.sendPasswordResetCode(user, code, OTP_TTL_MINUTES);
  } catch (err) {
    // The mail provider refused or could not be reached (in test mode, every
    // reset code to anyone but the Resend account owner). Nothing reached an
    // inbox, so this attempt must not count: no cooldown, no place in the
    // hourly cap, and any earlier code keeps working. The reason goes to the
    // log, and the person gets a message instead of "Internal server error".
    console.error(`[email] could not send the ${purpose} code:`, err.message);
    user.otp = previous;
    await user.save({ validateBeforeSave: false });
    throw new ApiError(503, "We couldn't send the email with your code. Please try again in a few minutes.", {
      code: 'EMAIL_NOT_SENT',
    });
  }

  // With no mail provider configured nothing reaches an inbox, so development
  // builds get a sign-up code back to show on screen. Never in production, and
  // never a reset code: a server started without NODE_ENV=production would
  // otherwise hand anyone a new password for any account. Locally the reset
  // email, code included, is printed to the server console instead.
  if (!emailService.isConfigured() && env.nodeEnv !== 'production' && purpose === PURPOSE.VERIFY) {
    result.devOtp = code;
  }
  return result;
};

/**
 * Checks a submitted code. Wrong guesses are counted against the code, and it
 * dies after a few, so a 6-digit code can't be brute-forced.
 * Returns the user (loaded with +otp) on success; throws otherwise.
 */
const consumeOtp = async (email, code, purpose) => {
  const invalid = () => ApiError.badRequest('Invalid or expired code');

  const user = await User.findOne({ email: email.toLowerCase() }).select('+otp');
  const otp = user?.otp;
  if (!otp?.hash || otp.purpose !== purpose || otp.expiresAt < new Date()) throw invalid();

  if (otp.attempts >= OTP_MAX_ATTEMPTS) {
    throw ApiError.badRequest('Too many wrong attempts. Please request a new code.');
  }
  if (otp.hash !== hashOtp(code)) {
    user.otp.attempts += 1;
    await user.save({ validateBeforeSave: false });
    const left = OTP_MAX_ATTEMPTS - user.otp.attempts;
    throw ApiError.badRequest(
      left > 0
        ? `That code isn't right. ${left} attempt${left === 1 ? '' : 's'} left.`
        : 'Too many wrong attempts. Please request a new code.'
    );
  }
  return user;
};

// A used code must never work twice; the send counters stay so limits still hold.
const burnOtp = (user) => {
  user.otp.hash = undefined;
  user.otp.expiresAt = undefined;
};

// Verifies Google ID tokens against Google's public keys — no client secret needed.
const googleClient = new OAuth2Client();

const signToken = (userId) =>
  jwt.sign({ sub: userId.toString() }, env.jwtSecret, { expiresIn: env.jwtExpiresIn });

// An administrator has blocked this account from the admin panel. The code
// matters more than the wording: the app branches on ACCOUNT_SUSPENDED to sign
// the person out, so the message can be reworded without touching the app.
// The same check runs on every request in middleware/auth.js, which is what
// ends a session already in progress.
const assertNotSuspended = (user) => {
  if (user.isActive === false) {
    throw new ApiError(403, 'Your account has been blocked by an administrator.', {
      code: 'ACCOUNT_SUSPENDED',
    });
  }
};

// Every successful sign-in ends here, so the last-login stamp is written in one
// place rather than being forgotten in one of three. validateBeforeSave is off
// because a Google account has no password and would fail full validation.
const completeLogin = async (user) => {
  assertNotSuspended(user);
  user.lastLoginAt = new Date();
  await user.save({ validateBeforeSave: false });
  return { user, token: signToken(user._id) };
};

/**
 * Step 1 of sign-up: create the account as unverified and email a code. No
 * session is issued here; that only happens once the code is entered
 * (verifyEmail), which is what proves the address is real and theirs.
 */
const register = async ({ name, email: rawEmail, password, phone }) => {
  const email = await assertUsableEmail(rawEmail);

  let user = await User.findOne({ email }).select('+otp');
  if (user && user.emailVerified !== false) {
    throw ApiError.conflict('An account with this email already exists');
  }

  if (user) {
    // An earlier sign-up with this address was never verified, so nobody has
    // proved they own it. Let this attempt take it over; otherwise anyone
    // could block a stranger's email just by typing it in.
    user.name = name;
    user.password = password;
    if (phone) user.phone = phone;
    await user.save();
  } else {
    user = await User.create({ name, email, password, phone, emailVerified: false });
  }

  const sent = await issueOtp(user, PURPOSE.VERIFY);
  return { verificationRequired: true, email, ...sent };
};

// Step 2 of sign-up: the emailed code. Success logs the person in.
const verifyEmail = async (email, code) => {
  const user = await consumeOtp(email, code, PURPOSE.VERIFY);
  const shownInApp = Boolean(user.otp?.shown);
  burnOtp(user);
  user.emailVerified = true;
  // Signed in, but nobody has shown they can read this inbox (models/User.js).
  if (shownInApp) user.emailUnproven = true;
  await user.save({ validateBeforeSave: false });

  emailService.sendWelcome(user);
  return completeLogin(user);
};

// "Resend code" on the OTP screen, for either kind of code.
const resendCode = async (email, purpose) => {
  const user = await User.findOne({ email: email.toLowerCase() }).select('+otp');
  // Same answer whether or not the account exists, so this can't be used to
  // find out who has a Splix account.
  const silent = { sent: true, retryAfter: OTP_RESEND_COOLDOWN_MS / 1000 };
  if (!user) return silent;
  if (purpose === PURPOSE.VERIFY && user.emailVerified !== false) return silent;
  return issueOtp(user, purpose);
};

// Someone tried to sign in to an account that does not exist: never made, or
// deleted by an administrator. The app answers with an offer to sign up (the
// email filled in) rather than a dead end. Saying so does reveal that the
// address has no account, but sign-up already tells anyone that ("An account
// with this email already exists"), and password guesses on it still count
// towards the per-account limit (middleware/guessLimiter.js).
const noAccount = (email, extra = {}) =>
  new ApiError(404, "There's no Daizo account for this email. Sign up to create one.", {
    code: 'NO_ACCOUNT',
    data: { email, ...extra },
  });

const login = async ({ email, password }) => {
  const user = await User.findOne({ email: email.toLowerCase() }).select('+password +otp');
  if (!user) throw noAccount(email.toLowerCase().trim());
  // An account created with Google has no password to check.
  if (!user.password) {
    throw ApiError.unauthorized(
      user.appleId && !user.googleId
        ? 'This account uses Sign in with Apple. Please continue with Apple.'
        : 'This account uses Google sign-in. Please continue with Google.'
    );
  }
  if (!(await user.comparePassword(password))) {
    throw ApiError.unauthorized('Invalid email or password');
  }

  assertNotSuspended(user);

  // Right password, but the address was never confirmed: send them back to the
  // code screen. A fresh code goes out unless one was sent moments ago.
  if (user.emailVerified === false) {
    let sent = { retryAfter: retryAfterSeconds(user) };
    if (sent.retryAfter === 0) {
      try {
        sent = await issueOtp(user, PURPOSE.VERIFY);
      } catch (err) {
        if (err.statusCode !== 429) throw err;
      }
    }
    throw new ApiError(403, 'Please verify your email to continue. We sent you a code.', {
      code: 'EMAIL_NOT_VERIFIED',
      data: { email: user.email, retryAfter: sent.retryAfter, devOtp: sent.devOtp },
    });
  }

  return completeLogin(user);
};

/**
 * Google Sign-In covers both "sign up" and "log in": the app sends the ID
 * token Google gave it, we verify it's genuine and meant for this app, then
 * find the matching account (or create one) and issue our normal JWT.
 */
const loginWithGoogle = async (idToken, { intent } = {}) => {
  // Asked for each time: IDs can be added in the admin panel while the server runs.
  const clientIds = integrations.googleClientIds();
  if (clientIds.length === 0) {
    throw new ApiError(503, 'Google sign-in is not configured on the server');
  }

  let payload;
  try {
    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: clientIds,
    });
    payload = ticket.getPayload();
  } catch {
    // Bad signature, wrong audience, expired, or not from Google.
    throw ApiError.unauthorized('Google sign-in could not be verified. Please try again.');
  }

  const { sub: googleId, email, email_verified: emailVerified, name, picture } = payload;
  if (!email || !emailVerified) {
    throw ApiError.unauthorized('Your Google account email is not verified');
  }

  // 1. Returning Google user.
  let user = await User.findOne({ googleId });

  // 2. Same email already registered with a password — link Google to it so
  //    the person ends up with one account, not two.
  if (!user) {
    // Loaded with the hidden fields so that removing them below is saved.
    user = await User.findOne({ email: email.toLowerCase() }).select('+password +otp');
    if (user) {
      // If nobody ever proved they own this inbox (the code was never entered,
      // or was only shown in the app in test mode), whoever chose the password
      // may not be the person Google has just vouched for. Linking as-is would
      // let them keep signing in to this person's account with it. So the
      // password goes, and with it every session made before now (the model
      // records the reset); Google is the proof from here on, and a password
      // can be set again through "Forgot password".
      const unproven = user.emailVerified === false || user.emailUnproven === true;
      if (unproven) {
        user.password = undefined;
        user.otp = undefined;
      }
      user.googleId = googleId;
      // Google has verified this address, which settles it for us too.
      user.emailVerified = true;
      user.emailUnproven = undefined;
      if (!user.avatar && picture) user.avatar = picture;
      await user.save({ validateBeforeSave: false });
      if (unproven) realtime.disconnectUser(user._id);
    }
  }

  // 3. Brand-new person — this is the "sign up with Google" path. Pressed on
  //    the Log in screen (intent 'login') nothing is made: the app asks first,
  //    and calls again with intent 'signup' on a yes. So an account an admin
  //    deleted stays gone until its owner chooses to sign up again. Builds from
  //    before this send no intent and keep creating, as they always did.
  if (!user && intent === 'login') {
    throw noAccount(email.toLowerCase(), { name: name || null });
  }
  if (!user) {
    user = await User.create({
      name: name || email.split('@')[0],
      email,
      googleId,
      emailVerified: true,
      avatar: picture || null,
    });
  }

  return completeLogin(user);
};

/**
 * Sign in with Apple, for sign-up and sign-in alike, the way Google works
 * above: the iPhone sends Apple's identity token, it is checked against
 * Apple's public keys, and the matching account is found or made.
 *
 * `name` comes from the app: Apple hands the person's name to the app once,
 * the first time, and never puts it in the token. The email may be one of
 * Apple's private relay addresses ("...@privaterelay.appleid.com"), which
 * works as an address but is not one the person will recognise.
 */
const loginWithApple = async ({ identityToken, name, intent }) => {
  let apple;
  try {
    apple = await appleSignIn.verifyIdentityToken(identityToken);
  } catch {
    // Bad signature, wrong app, expired, or not from Apple.
    throw ApiError.unauthorized('Apple sign-in could not be verified. Please try again.');
  }

  // 1. Someone who has signed in with Apple before.
  let user = await User.findOne({ appleId: apple.appleId });

  // 2. The same address is registered already: one account, not two. Only on
  //    Apple's word that the address is theirs.
  if (!user && apple.email && apple.emailVerified) {
    user = await User.findOne({ email: apple.email }).select('+password +otp');
    if (user) {
      // As with Google: an inbox nobody proved may have a password chosen by
      // somebody else, so it goes, along with every session made with it.
      const unproven = user.emailVerified === false || user.emailUnproven === true;
      if (unproven) {
        user.password = undefined;
        user.otp = undefined;
      }
      user.appleId = apple.appleId;
      user.emailVerified = true;
      user.emailUnproven = undefined;
      await user.save({ validateBeforeSave: false });
      if (unproven) realtime.disconnectUser(user._id);
    }
  }

  // 3. Somebody new. From the Log in screen, asked first (as with Google).
  if (!user && intent === 'login') {
    throw noAccount(apple.email || null);
  }
  if (!user) {
    if (!apple.email || !apple.emailVerified) {
      throw ApiError.unauthorized('Apple did not share an email address. Please try again.');
    }
    const cleanName = String(name ?? '').trim().slice(0, 60);
    user = await User.create({
      name: cleanName.length >= 2 ? cleanName : apple.email.split('@')[0].slice(0, 60),
      email: apple.email,
      appleId: apple.appleId,
      emailVerified: true,
    });
  }

  return completeLogin(user);
};

const forgotPassword = (email) => resendCode(email, PURPOSE.RESET);

// The reset code is exchanged for a short-lived token that authorises exactly
// one thing: setting a new password.
const verifyOtp = async (email, otp) => {
  const user = await consumeOtp(email, otp, PURPOSE.RESET);

  const resetToken = jwt.sign(
    { sub: user._id.toString(), purpose: 'password-reset' },
    env.jwtSecret,
    { expiresIn: '15m' }
  );
  return { resetToken };
};

const resetPassword = async (resetToken, password) => {
  let payload;
  try {
    payload = jwt.verify(resetToken, env.jwtSecret);
  } catch {
    throw ApiError.unauthorized('Invalid or expired reset token');
  }
  if (payload.purpose !== 'password-reset') {
    throw ApiError.unauthorized('Invalid reset token');
  }

  // The code stays live until the password is actually changed, which is what
  // makes the reset token single-use: a second attempt finds it burned.
  const user = await User.findById(payload.sub).select('+otp');
  if (!user || !user.otp?.hash || user.otp.purpose !== PURPOSE.RESET) {
    throw ApiError.unauthorized('Reset request no longer valid');
  }

  user.password = password;
  burnOtp(user);
  // They just read a code from this inbox, so the address is proven too.
  user.emailVerified = true;
  user.emailUnproven = undefined;
  // Saving the new password also ends every session signed in before now
  // (models/User.js): whoever knew the old one is signed out everywhere.
  await user.save();
  realtime.disconnectUser(user._id);

  emailService.sendPasswordChanged(user);
  return { changed: true };
};

/**
 * The person's own invite code, created on first use and then permanent.
 * SPLIX-<first letters of their name>-<3 digits>, so it reads as theirs.
 */
const getInviteCode = async (userId) => {
  const user = await User.findById(userId).select('name inviteCode');
  if (!user) throw ApiError.notFound('User not found');
  if (user.inviteCode) return { code: user.inviteCode };

  const tag = (user.name.toUpperCase().replace(/[^A-Z]/g, '') + 'XXXX').slice(0, 4);
  // The unique index is the referee: on the rare clash, roll new digits.
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = `SPLIX-${tag}-${crypto.randomInt(100, 1000)}`;
    try {
      const updated = await User.findOneAndUpdate(
        { _id: userId, inviteCode: { $exists: false } },
        { $set: { inviteCode: code } },
        { new: true }
      ).select('inviteCode');
      // Null means another request of theirs set it first; use that one.
      if (updated) return { code: updated.inviteCode };
      const current = await User.findById(userId).select('inviteCode');
      return { code: current.inviteCode };
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
  }
  throw new ApiError(503, 'Could not create an invite code. Please try again.');
};

/**
 * The person's own profile edits: the Complete Profile screen after sign-up
 * and Edit Profile later. Only the fields sent are changed. Email is not
 * editable here, since changing it would need the address verified again.
 */
const updateProfile = async (userId, { name, username, phone, bio }) => {
  const user = await User.findById(userId);
  if (!user) throw ApiError.notFound('User not found');

  if (username !== undefined && username !== user.username) {
    const taken = await User.exists({ username, _id: { $ne: userId } });
    if (taken) throw ApiError.conflict('That username is already taken');
    user.username = username;
  }
  if (name !== undefined) user.name = name;
  if (phone !== undefined) user.phone = phone;
  if (bio !== undefined) user.bio = bio;

  try {
    // A Google account has no password and would fail full validation; the
    // route's schema has already checked every field being written.
    await user.save({ validateBeforeSave: false });
  } catch (err) {
    // Two people claiming the same name at the same moment: the index decides.
    if (err.code === 11000) throw ApiError.conflict('That username is already taken');
    throw err;
  }
  return user;
};

module.exports = {
  getInviteCode,
  updateProfile,
  register,
  verifyEmail,
  resendCode,
  login,
  loginWithGoogle,
  loginWithApple,
  forgotPassword,
  verifyOtp,
  resetPassword,
};
