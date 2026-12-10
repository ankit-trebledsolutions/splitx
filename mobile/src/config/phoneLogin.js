// Phone number login. Our server sends the SMS through MSG91 and checks the
// code; the app only talks to our server (POST /auth/phone/send-code, then
// POST /auth/phone; POST /auth/phone/link to add a number to an account).
//
// Off until the server side is live (Notes for Rajeev, "Phone login with
// MSG91"), so nobody sees a button that fails. Then set this to true.
export const PHONE_LOGIN_READY = false;

const ALL_COUNTRIES = [
  { code: 'IN', dial: '+91', flag: '🇮🇳', name: 'India', digits: 10 },
  { code: 'US', dial: '+1', flag: '🇺🇸', name: 'United States', digits: 10 },
  { code: 'GB', dial: '+44', flag: '🇬🇧', name: 'United Kingdom', digits: 10 },
  { code: 'AE', dial: '+971', flag: '🇦🇪', name: 'UAE', digits: 9 },
  { code: 'CA', dial: '+1', flag: '🇨🇦', name: 'Canada', digits: 10 },
  { code: 'AU', dial: '+61', flag: '🇦🇺', name: 'Australia', digits: 9 },
  { code: 'SG', dial: '+65', flag: '🇸🇬', name: 'Singapore', digits: 8 },
];

// Rajeev's server takes Indian numbers only for now (PHONE_COUNTRY_NOT_ALLOWED
// otherwise). Add codes here when the server allows more countries.
const ENABLED_COUNTRIES = ['IN'];
export const COUNTRIES = ALL_COUNTRIES.filter((c) => ENABLED_COUNTRIES.includes(c.code));

// Server error codes → what the person sees. Anything else shows the server's own message.
export const PHONE_ERRORS = {
  OTP_WRONG: 'That code is not right. Check the SMS and try again.',
  OTP_EXPIRED: 'That code has expired. Tap Resend code.',
  OTP_USED: 'That code was already used. Tap Resend code.',
  OTP_TOO_MANY: 'Too many wrong codes. Tap Resend code for a new one.',
  OTP_COOLDOWN: 'Please wait a moment before asking for another code.',
  PHONE_RATE_LIMITED: 'Too many tries. Please wait a little and try again.',
  PHONE_INVALID: 'That number does not look right. Please check it.',
  PHONE_COUNTRY_NOT_ALLOWED: 'Phone sign-in works with Indian (+91) numbers for now.',
  PHONE_IN_USE: 'This number is already on another Daizo account.',
  SMS_NOT_SENT: 'We could not send the SMS. Please try again in a minute.',
  SMS_UNAVAILABLE: 'We could not send the SMS. Please try again in a minute.',
  PHONE_LOGIN_NOT_CONFIGURED: 'Phone sign-in is not switched on yet. Please use another way to sign in for now.',
};

export const phoneErrorText = (err) => PHONE_ERRORS[err?.code] || err?.message || 'Something went wrong. Please try again.';
