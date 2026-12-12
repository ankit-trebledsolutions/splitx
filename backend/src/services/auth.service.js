const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { OAuth2Client } = require('google-auth-library');
const appleSignIn = require('./appleSignIn.service');
const appleRevoke = require('./appleRevoke.service');
const env = require('../config/env');
const User = require('../models/User');
const ApiError = require('../utils/ApiError');
const emailService = require('./email.service');
const integrations = require('../integrations/store');
const { assertUsableEmail } = require('../utils/emailCheck');
const { normalizePhone } = require('../utils/phone');
const firebaseAuth = require('./firebaseAuth.service');
const msg91 = require('./msg91.service');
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
    if (phone) user.phone = normalizePhone(phone);
    await user.save();
  } else {
    user = await User.create({ name, email, password, phone: normalizePhone(phone), emailVerified: false });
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
// A name from the app: `name`, or Apple's fullName as text or as its object.
const appleName = (name, fullName) => {
  if (name && String(name).trim()) return String(name).trim();
  if (typeof fullName === 'string') return fullName.trim();
  if (fullName && typeof fullName === 'object') {
    return [fullName.givenName, fullName.middleName, fullName.familyName]
      .filter((part) => part && String(part).trim())
      .join(' ')
      .trim();
  }
  return '';
};

const isRelayAddress = (email) => /@privaterelay\.appleid\.com$/i.test(email || '');

const loginWithApple = async ({ identityToken, name, fullName, authorizationCode, intent }) => {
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
    // Apple's word for the address, or no address at all: an account needs
    // none now (as with phone sign-in).
    const email = apple.email && apple.emailVerified ? apple.email : null;
    const cleanName = appleName(name, fullName).slice(0, 60);
    // Without a name from Apple: the address before the @, unless it is one
    // of Apple's private relay addresses (random letters); then the app asks
    // on Complete Profile, as for phone accounts.
    const fallback = email && !isRelayAddress(email) ? email.split('@')[0].slice(0, 60) : '';
    const named = cleanName.length >= 2 || fallback.length >= 2;
    try {
      user = await User.create({
        name: cleanName.length >= 2 ? cleanName : fallback.length >= 2 ? fallback : PHONE_STAND_IN_NAME,
        ...(email ? { email, emailVerified: true } : {}),
        appleId: apple.appleId,
        ...(named ? {} : { namePending: true }),
      });
    } catch (err) {
      // Two sign-ins at once: one account is made, the other finds it.
      if (err.code !== 11000) throw err;
      user = await User.findOne({ appleId: apple.appleId });
      if (!user) throw err;
    }
  }

  // Kept so Apple can be told to forget this sign-in if the account is
  // deleted. Never stops the sign-in.
  const sealed = await appleRevoke.tokenToKeep(authorizationCode);
  if (sealed) await User.updateOne({ _id: user._id }, { $set: { appleRefreshToken: sealed } });

  return completeLogin(user);
};

// ---- Phone-number sign-in (Firebase) ---------------------------------------

// The name an account made by phone number carries until the person gives
// one on Complete Profile (models/User.js namePending).
const PHONE_STAND_IN_NAME = 'Daizo user';

// Sign-ins per confirmed number, per hour. Counted after Firebase has vouched
// for the number, so nobody can use up a stranger's allowance with made-up
// tokens; what it stops is one confirmed number being hammered.
const PHONE_MAX_PER_HOUR = 10;
const phoneAttempts = new Map(); // phone -> { windowStart, count }

const countPhoneAttempt = (phone, now = Date.now()) => {
  // Old windows are dropped as we go, so the map never outgrows an hour of numbers.
  if (phoneAttempts.size > 10000) {
    for (const [key, entry] of phoneAttempts) {
      if (now - entry.windowStart >= HOUR_MS) phoneAttempts.delete(key);
    }
  }
  const entry = phoneAttempts.get(phone);
  if (!entry || now - entry.windowStart >= HOUR_MS) {
    phoneAttempts.set(phone, { windowStart: now, count: 1 });
    return;
  }
  if (entry.count >= PHONE_MAX_PER_HOUR) {
    const retryAfter = Math.ceil((entry.windowStart + HOUR_MS - now) / 1000);
    throw new ApiError(429, 'Too many sign-ins with this number. Please try again later.', {
      code: 'PHONE_RATE_LIMITED',
      data: { retryAfter },
    });
  }
  entry.count += 1;
};

// For tests.
const resetPhoneAttempts = () => phoneAttempts.clear();

/**
 * POST /auth/phone. The app has had the person type the SMS code Firebase
 * sent, and sends the token Firebase gave it. The number is read from that
 * token alone. The account with that confirmed number signs in; if there is
 * none, one is made: number confirmed, no email, no password. It answers
 * exactly like Google sign-in, { user, token }.
 *
 * Only numbers confirmed by SMS are ever matched (`verifiedPhone`). A number
 * somebody once typed in Edit Profile (`phone`) proves nothing and is never
 * used to find an account; its owner adds it with POST /auth/phone/link.
 *
 * `name` is optional, for an app that asks for it on the phone screen. With
 * none, the account gets a stand-in name and the app asks on Complete Profile.
 */
/**
 * The number a sign-in proves, one of two ways:
 *   { phone, code }  the code MSG91 texted to that number (POST /auth/phone/send-code first)
 *   { idToken }      Firebase's token after its own SMS (kept for apps built on it)
 * Never the number alone.
 */
const provenPhone = async ({ idToken, phone, code }) => {
  if (idToken) return (await firebaseAuth.verifyPhoneToken(idToken)).phone;
  return msg91.checkCode(phone, code);
};

// POST /auth/phone/send-code: MSG91 texts a sign-in code to the number.
const sendPhoneCode = (phone) => msg91.sendCode(phone);

const loginWithPhone = async ({ idToken, phone: typedPhone, code, name }) => {
  const phone = await provenPhone({ idToken, phone: typedPhone, code });
  countPhoneAttempt(phone);

  let user = await User.findOne({ verifiedPhone: phone });
  if (!user) {
    const cleanName = String(name ?? '').trim().slice(0, 60);
    const named = cleanName.length >= 2;
    try {
      user = await User.create({
        name: named ? cleanName : PHONE_STAND_IN_NAME,
        phone,
        verifiedPhone: phone,
        phoneVerifiedAt: new Date(),
        ...(named ? {} : { namePending: true }),
      });
    } catch (err) {
      // The same number from two phones at the same moment: the index lets
      // one account through, and the other request signs in to it.
      if (err.code !== 11000) throw err;
      user = await User.findOne({ verifiedPhone: phone });
      if (!user) throw err;
    }
  }

  // Blocked from the admin panel: ACCOUNT_SUSPENDED, as for every sign-in.
  return completeLogin(user);
};

/**
 * POST /auth/phone/link: someone signed in another way (email, Google, Apple)
 * confirms a number by SMS, and from then on can also sign in with it. A
 * number another account already signs in with is refused: 409 PHONE_IN_USE.
 * Confirming a different number replaces the one linked before.
 */
const linkPhone = async (userId, proof) => {
  const phone = await provenPhone(proof);
  countPhoneAttempt(phone);

  const user = await User.findById(userId);
  if (!user) throw ApiError.notFound('User not found');

  const inUse = () =>
    new ApiError(409, 'This number is already used by another Daizo account.', { code: 'PHONE_IN_USE' });
  if (user.verifiedPhone !== phone) {
    if (await User.exists({ verifiedPhone: phone, _id: { $ne: user._id } })) throw inUse();
    user.verifiedPhone = phone;
    user.phoneVerifiedAt = new Date();
  }
  // The profile number follows: it is now one the person has proved is theirs.
  user.phone = phone;

  try {
    // A Google or Apple account has no password and would fail full validation.
    await user.save({ validateBeforeSave: false });
  } catch (err) {
    if (err.code === 11000) throw inUse();
    throw err;
  }
  return user;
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
const updateProfile = async (userId, { name, username, phone, bio, currency }) => {
  const user = await User.findById(userId);
  if (!user) throw ApiError.notFound('User not found');

  if (username !== undefined && username !== user.username) {
    const taken = await User.exists({ username, _id: { $ne: userId } });
    if (taken) throw ApiError.conflict('That username is already taken');
    user.username = username;
  }
  if (name !== undefined) {
    user.name = name;
    // An account made by phone number has its real name now.
    user.namePending = undefined;
  }
  // Stored as +<country code><number> (utils/phone.js). Changing it here does
  // not change the number the person signs in with (`verifiedPhone`): that
  // takes an SMS, through POST /auth/phone/link.
  if (phone !== undefined) user.phone = normalizePhone(phone);
  if (bio !== undefined) user.bio = bio;
  if (currency !== undefined) user.currency = currency;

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
  loginWithPhone,
  sendPhoneCode,
  linkPhone,
  resetPhoneAttempts,
  PHONE_STAND_IN_NAME,
  PHONE_MAX_PER_HOUR,
  forgotPassword,
  verifyOtp,
  resetPassword,
};
