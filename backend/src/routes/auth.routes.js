const { Router } = require('express');
const { z } = require('zod');
const validate = require('../middleware/validate');
const { protect } = require('../middleware/auth');
const { CURRENCIES } = require('../utils/money');
const controller = require('../controllers/auth.controller');
const { loginLimiter, phoneLimiter } = require('../middleware/guessLimiter');

const router = Router();

// Lowercase letters, digits, dots and underscores; lowercased before the check
// so "Jane.Doe" is accepted and stored as "jane.doe".
const usernameField = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._]{3,20}$/, 'Username must be 3-20 letters, numbers, dots or underscores');

// Loose on purpose: people type spaces, dashes and brackets. What matters is
// 7-15 digits, the range E.164 allows, with an optional leading +.
const phoneField = z
  .string()
  .trim()
  .max(20, 'Phone number is too long')
  .refine(
    (v) => /^\+?[\d\s()-]+$/.test(v) && /^\d{7,15}$/.test(v.replace(/\D/g, '')),
    'Enter a valid phone number'
  );

const registerSchema = {
  body: z.object({
    name: z.string().min(2, 'Name must be at least 2 characters').max(60),
    email: z.string().email('A valid email is required'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    // Optional here: the Complete Profile screen asks for it if it is missing.
    phone: phoneField.optional(),
  }),
};

const updateMeSchema = {
  body: z
    .object({
      name: z.string().trim().min(2, 'Name must be at least 2 characters').max(60).optional(),
      username: usernameField.optional(),
      phone: phoneField.optional(),
      bio: z.string().trim().max(160, 'Bio must be 160 characters or fewer').optional(),
      // Exactly one of these: anything else is 400.
      currency: z.enum(CURRENCIES, { message: 'Currency must be INR, USD, EUR or GBP' }).optional(),
    })
    .strict(),
};

const loginSchema = {
  body: z.object({
    email: z.string().email('A valid email is required'),
    password: z.string().min(1, 'Password is required'),
  }),
};

// `name` or `fullName` is what Apple gave the app the first time the person
// signed in; it is not in the token, and is only used when the account is
// being made. `fullName` may be text or Apple's own object ({ givenName,
// familyName, ... }). `email` is accepted and not used: the address is only
// ever taken from Apple's token. `authorizationCode` lets the server revoke
// the sign-in with Apple if the account is deleted later.
const appleNamePart = z.string().trim().max(60).nullish();
const appleSchema = {
  body: z.object({
    identityToken: z.string().min(1, 'Apple identity token is required').max(8192),
    name: z.string().trim().max(60).nullish(),
    fullName: z
      .union([
        z.string().trim().max(120),
        z
          .object({ givenName: appleNamePart, middleName: appleNamePart, familyName: appleNamePart, nickname: appleNamePart })
          .passthrough(),
      ])
      .nullish(),
    email: z.string().trim().max(320).nullish(),
    authorizationCode: z.string().trim().max(4096).nullish(),
    intent: z.enum(['login', 'signup']).optional(),
  }),
};

// `intent` says which screen the button was on: from Log in, no account is
// made for somebody new (they are asked first); from Sign up, or from a build
// that sends nothing, it is.
const googleSchema = {
  body: z.object({
    idToken: z.string().min(1, 'Google ID token is required'),
    intent: z.enum(['login', 'signup']).optional(),
  }),
};

// The token Firebase gave the app once the SMS code was typed. The phone
// number is read from it and never taken from the request. `name` is optional:
// only used when the account is being made (auth.service loginWithPhone).
const firebaseToken = z.string().min(1, 'Firebase ID token is required').max(4096, 'Firebase ID token is too long');
// The number as typed ("+91 98765 43210"); msg91.service puts it in the stored form.
const phoneNumber = z.string().trim().min(7, 'A phone number is required').max(24, 'This phone number is too long');
const smsCode = z.string().trim().regex(/^\d{4,9}$/, 'Enter the code from the SMS');
// Either the SMS code MSG91 sent to the number, or (older apps) Firebase's token.
const phoneProof = (extra = {}) =>
  z
    .object({ idToken: firebaseToken.optional(), phone: phoneNumber.optional(), code: smsCode.optional(), ...extra })
    .refine((body) => body.idToken || (body.phone && body.code), {
      message: 'Send the phone number and the code from the SMS',
    });
const phoneSchema = { body: phoneProof({ name: z.string().trim().max(60).optional() }) };
const linkPhoneSchema = { body: phoneProof() };
const sendPhoneCodeSchema = { body: z.object({ phone: phoneNumber }) };
// POST /auth/phone/verify (Rishi's spec, 8 Dec): the number and its code only.
const verifyPhoneSchema = {
  body: z.object({ phone: phoneNumber, code: smsCode, name: z.string().trim().max(60).optional() }),
};

const forgotPasswordSchema = {
  body: z.object({ email: z.string().email('A valid email is required') }),
};

const verifyOtpSchema = {
  body: z.object({
    email: z.string().email('A valid email is required'),
    otp: z.string().regex(/^\d{6}$/, 'Code must be 6 digits'),
  }),
};

const resendCodeSchema = {
  body: z.object({
    email: z.string().email('A valid email is required'),
    purpose: z.enum(['verify-email', 'reset-password']),
  }),
};

const resetPasswordSchema = {
  body: z.object({
    resetToken: z.string().min(1, 'Reset token is required'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
  }),
};

router.post('/register', validate(registerSchema), controller.register);
router.post('/verify-email', validate(verifyOtpSchema), controller.verifyEmail);
router.post('/resend-code', validate(resendCodeSchema), controller.resendCode);
router.post('/login', loginLimiter, validate(loginSchema), controller.login);
router.post('/google', validate(googleSchema), controller.googleLogin);
router.post('/apple', validate(appleSchema), controller.appleLogin);
router.post('/phone/send-code', phoneLimiter, validate(sendPhoneCodeSchema), controller.sendPhoneCode);
router.post('/phone', phoneLimiter, validate(phoneSchema), controller.phoneLogin);
// The same two steps under the names the iPhone app uses (Rishi, 8 Dec).
router.post('/phone/send', phoneLimiter, validate(sendPhoneCodeSchema), controller.sendPhoneCode);
router.post('/phone/verify', phoneLimiter, validate(verifyPhoneSchema), controller.phoneLogin);
router.post('/phone/link', protect, phoneLimiter, validate(linkPhoneSchema), controller.linkPhone);
router.get('/me', protect, controller.me);
router.patch('/me', protect, validate(updateMeSchema), controller.updateMe);
router.get('/invite-code', protect, controller.inviteCode);
router.post('/forgot-password', validate(forgotPasswordSchema), controller.forgotPassword);
router.post('/verify-otp', validate(verifyOtpSchema), controller.verifyOtp);
router.post('/reset-password', validate(resetPasswordSchema), controller.resetPassword);

module.exports = router;
