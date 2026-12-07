/**
 * Phone numbers as accounts keep them: "+<country code><number>", digits only
 * after the plus (E.164), which is also how Firebase writes the number it
 * confirmed by SMS. Indian mobiles are by far the most common, and people
 * type them every which way, so these are recognised and given +91:
 *
 *   "98765 43210", "098765-43210", "91 98765 43210"  ->  "+919876543210"
 *
 * A number written with a + keeps its own country code ("+1 (415) 555-0100"
 * -> "+14155550100"). Anything else is kept as it was typed: there is no
 * telling which country it belongs to, and guessing would put a stranger's
 * number on the account.
 */

const INDIAN_MOBILE = /^[6-9]\d{9}$/;

const normalizePhone = (value) => {
  if (value === undefined || value === null) return value;
  const typed = String(value).trim();
  if (typed === '') return typed;

  const digits = typed.replace(/\D/g, '');
  if (typed.startsWith('+')) {
    return digits.length >= 7 && digits.length <= 15 ? `+${digits}` : typed;
  }
  if (INDIAN_MOBILE.test(digits)) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith('0') && INDIAN_MOBILE.test(digits.slice(1))) {
    return `+91${digits.slice(1)}`;
  }
  if (digits.length === 12 && digits.startsWith('91') && INDIAN_MOBILE.test(digits.slice(2))) {
    return `+${digits}`;
  }
  return typed;
};

// A number in the stored form: a plus and 7 to 15 digits.
const isE164 = (value) => /^\+\d{7,15}$/.test(String(value ?? ''));

module.exports = { normalizePhone, isE164 };
