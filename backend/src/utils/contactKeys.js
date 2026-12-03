/**
 * How a phone number or an email address from someone's contacts is compared
 * with the ones accounts hold.
 *
 * Phone numbers are typed every which way ("+91 98765 43210", "098765-43210",
 * "9876543210"), so two are taken as the same when their last ten digits
 * agree. That drops the country code, which contacts often leave out. A number
 * with fewer than seven digits is not a phone number here.
 */
const PHONE_KEY_DIGITS = 10;

const phoneKey = (value) => {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return digits.slice(-PHONE_KEY_DIGITS);
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const emailKey = (value) => {
  const email = String(value ?? '').trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
};

module.exports = { phoneKey, emailKey };
