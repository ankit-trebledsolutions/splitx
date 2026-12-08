const crypto = require('crypto');
const ApiError = require('../utils/ApiError');
const integrations = require('../integrations/store');
const { normalizePhone, isE164 } = require('../utils/phone');

/**
 * Phone sign-in codes by SMS, through MSG91 (Dec 2026, in place of Firebase's
 * SMS). Our server asks MSG91 to text a code to the number, and later asks
 * MSG91 whether the code the person typed is the one it sent. Only then is the
 * number treated as theirs: the number comes from the app, but it proves
 * nothing until the code sent to it comes back.
 *
 * MSG91 OTP API (docs.msg91.com/otp):
 *   POST /api/v5/otp?template_id&mobile&otp_length&otp_expiry   -> { type: "success", request_id }
 *   GET  /api/v5/otp/verify?otp&mobile                            -> { type: "success" | "error", message }
 * Both take the auth key in the `authkey` header. A wrong or expired code is
 * still HTTP 200, with type "error": the type decides, not the status.
 *
 * Settings: admin panel, Third-Party APIs, "MSG91 (phone sign-in SMS)".
 */

const BASE = 'https://control.msg91.com/api/v5/otp';
const TIMEOUT_MS = 15000;

// Brakes, per number. A text costs money and lands on someone's phone, so a
// number gets a new code at most every 30 seconds and 5 times an hour; and a
// code can be guessed at most 5 times before a new one is needed.
const RESEND_AFTER_S = 30;
const SENDS_PER_HOUR = 5;
const WRONG_PER_CODE = 5;
const HOUR_MS = 60 * 60 * 1000;

const NOT_SET_UP = () =>
  new ApiError(503, 'Phone sign-in is not set up on the server yet. Please use email, Google or Apple for now.', {
    code: 'PHONE_LOGIN_NOT_CONFIGURED',
  });

const UNAVAILABLE = () =>
  new ApiError(502, 'We could not reach the SMS service. Please try again in a minute.', { code: 'SMS_UNAVAILABLE' });

const refuseInTests = () => {
  throw new Error('No outside calls in tests: mock msg91.outside.call');
};

// The one place that reaches MSG91, so tests can stand in for it.
const outside = {
  call:
    process.env.NODE_ENV === 'test'
      ? refuseInTests
      : async (url, { method, authKey }) => {
          const res = await fetch(url, {
            method,
            headers: { authkey: authKey, 'content-type': 'application/json', accept: 'application/json' },
            body: method === 'POST' ? '{}' : undefined,
            signal: AbortSignal.timeout(TIMEOUT_MS),
          });
          const body = await res.json().catch(() => null);
          return { status: res.status, body };
        },
};

// "+919999999999=123456, +15555550100=654321" -> Map(number -> code). For App
// Store review and testing: these numbers get no SMS and take their fixed code.
const testNumbersOf = (text) => {
  const numbers = new Map();
  for (const part of String(text ?? '').split(',')) {
    const match = /^\s*(\+?[\d\s-]{7,20})\s*=\s*(\d{4,9})\s*$/.exec(part);
    if (!match) continue;
    const phone = normalizePhone(match[1]);
    if (isE164(phone)) numbers.set(phone, match[2]);
  }
  return numbers;
};

const config = () => {
  const values = integrations.msg91();
  const length = Number(values.otpLength);
  const expiry = Number(values.otpExpiry);
  return {
    authKey: String(values.authKey || '').trim(),
    templateId: String(values.templateId || '').trim(),
    otpLength: Number.isInteger(length) && length >= 4 && length <= 9 ? length : 6,
    otpExpiry: Number.isInteger(expiry) && expiry >= 1 && expiry <= 60 ? expiry : 10,
    countries: String(values.countries || '91')
      .split(',')
      .map((code) => code.trim())
      .filter((code) => /^\d{1,3}$/.test(code)),
    testNumbers: testNumbersOf(values.testNumbers),
  };
};

const isConfigured = () => {
  const { authKey, templateId } = config();
  return Boolean(authKey && templateId);
};

/**
 * The number as accounts keep it ("+919876543210"), or a 400 saying what is
 * wrong. Only countries listed in the panel (India by default): SMS to other
 * countries needs its own MSG91 setup and costs more.
 */
const phoneFrom = (typed, countries) => {
  const phone = normalizePhone(typed);
  if (!isE164(phone)) {
    throw new ApiError(400, 'Please enter the mobile number with its country code, for example +91 98765 43210.', {
      code: 'PHONE_INVALID',
    });
  }
  if (!countries.some((code) => phone.startsWith(`+${code}`))) {
    throw new ApiError(400, 'Phone sign-in is not available for this country yet.', { code: 'PHONE_COUNTRY_NOT_ALLOWED' });
  }
  return phone;
};

// What we remember per number: when codes went out, and wrong tries since the
// last one. Kept in memory: an hour at most, swept as it grows.
const state = new Map();

const stateOf = (phone, now) => {
  if (state.size > 10000) {
    for (const [key, entry] of state) {
      if (now - (entry.sends.at(-1) ?? 0) >= HOUR_MS) state.delete(key);
    }
  }
  let entry = state.get(phone);
  if (!entry) {
    entry = { sends: [], wrong: 0 };
    state.set(phone, entry);
  }
  entry.sends = entry.sends.filter((at) => now - at < HOUR_MS);
  return entry;
};

const same = (a, b) => {
  const left = crypto.createHash('sha256').update(String(a)).digest();
  const right = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(left, right);
};

/**
 * Texts a new code to the number. Resolves to { phone, length, expiresIn,
 * retryAfter, resendAfter } (seconds; resendAfter is retryAfter under the name
 * the iPhone app reads), for the app's code screen.
 */
const sendCode = async (typed, now = Date.now()) => {
  const settings = config();
  if (!settings.authKey || !settings.templateId) throw NOT_SET_UP();
  const phone = phoneFrom(typed, settings.countries);

  const entry = stateOf(phone, now);
  const last = entry.sends.at(-1);
  if (last && now - last < RESEND_AFTER_S * 1000) {
    const retryAfter = Math.ceil((last + RESEND_AFTER_S * 1000 - now) / 1000);
    throw new ApiError(429, `Please wait ${retryAfter} seconds before asking for a new code.`, {
      code: 'OTP_COOLDOWN',
      data: { retryAfter, resendAfter: retryAfter },
    });
  }
  if (entry.sends.length >= SENDS_PER_HOUR) {
    const retryAfter = Math.ceil((entry.sends[0] + HOUR_MS - now) / 1000);
    throw new ApiError(429, 'Too many codes for this number. Please try again later.', {
      code: 'PHONE_RATE_LIMITED',
      data: { retryAfter, resendAfter: retryAfter },
    });
  }

  const test = settings.testNumbers.get(phone);
  if (!test) {
    const query = new URLSearchParams({
      template_id: settings.templateId,
      mobile: phone.slice(1),
      otp_length: String(settings.otpLength),
      otp_expiry: String(settings.otpExpiry),
      realTimeResponse: '1',
    });
    let answer;
    try {
      answer = await outside.call(`${BASE}?${query}`, { method: 'POST', authKey: settings.authKey });
    } catch (err) {
      console.error(`[msg91] send failed: ${err.message}`);
      throw UNAVAILABLE();
    }
    if (answer.status !== 200 || answer.body?.type !== 'success') {
      // Our settings (key, template) or MSG91 itself: never the person's fault.
      console.error(`[msg91] send refused (${answer.status}): ${JSON.stringify(answer.body).slice(0, 300)}`);
      throw new ApiError(502, 'We could not send the code. Please try again in a minute.', { code: 'SMS_NOT_SENT' });
    }
  }

  entry.sends.push(now);
  entry.wrong = 0;
  return {
    phone,
    length: test ? test.length : settings.otpLength,
    expiresIn: settings.otpExpiry * 60,
    retryAfter: RESEND_AFTER_S,
    resendAfter: RESEND_AFTER_S,
  };
};

const WRONG = () => new ApiError(400, 'That code is not right. Please check it and try again.', { code: 'OTP_WRONG' });

/**
 * Asks MSG91 whether `code` is the one it texted to the number. Resolves to
 * the number in stored form when it is; anything else is an error the app can
 * show as it is.
 */
const checkCode = async (typed, code, now = Date.now()) => {
  const settings = config();
  if (!settings.authKey || !settings.templateId) throw NOT_SET_UP();
  const phone = phoneFrom(typed, settings.countries);
  const entry = stateOf(phone, now);
  if (entry.wrong >= WRONG_PER_CODE) {
    throw new ApiError(429, 'Too many wrong codes. Please ask for a new code.', { code: 'OTP_TOO_MANY' });
  }

  const test = settings.testNumbers.get(phone);
  if (test) {
    if (!same(test, code)) {
      entry.wrong += 1;
      throw WRONG();
    }
    entry.wrong = 0;
    return phone;
  }

  const query = new URLSearchParams({ otp: String(code), mobile: phone.slice(1) });
  let answer;
  try {
    answer = await outside.call(`${BASE}/verify?${query}`, { method: 'GET', authKey: settings.authKey });
  } catch (err) {
    console.error(`[msg91] verify failed: ${err.message}`);
    throw UNAVAILABLE();
  }
  if (answer.status === 200 && answer.body?.type === 'success') {
    entry.wrong = 0;
    return phone;
  }
  if (answer.status !== 200) {
    console.error(`[msg91] verify refused (${answer.status}): ${JSON.stringify(answer.body).slice(0, 300)}`);
    throw UNAVAILABLE();
  }

  const message = String(answer.body?.message ?? '');
  if (/expired/i.test(message)) {
    throw new ApiError(400, 'That code has expired. Tap Resend to get a new one.', { code: 'OTP_EXPIRED' });
  }
  if (/already verified/i.test(message)) {
    throw new ApiError(400, 'This code was already used. Please ask for a new one.', { code: 'OTP_USED' });
  }
  if (/max|limit/i.test(message)) {
    throw new ApiError(429, 'Too many wrong codes. Please ask for a new code.', { code: 'OTP_TOO_MANY' });
  }
  entry.wrong += 1;
  throw WRONG();
};

module.exports = {
  outside,
  config,
  isConfigured,
  testNumbersOf,
  sendCode,
  checkCode,
  _state: state,
  RESEND_AFTER_S,
  SENDS_PER_HOUR,
  WRONG_PER_CODE,
};
