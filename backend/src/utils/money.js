/**
 * Money as each person reads it (Rishi's currency brief, 12 Dec 2026).
 *
 * Amounts are stored as plain numbers and never converted: a person picks
 * ₹, $, € or £ and only the symbol and the digit grouping change. Text the
 * server writes about money uses the reader's currency: the person's saved
 * one for pushes and notifications, the X-Currency header of the request for
 * Tell Daizo answers. Anyone with none saved reads rupees, as before.
 */
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP'];
const SYMBOLS = { INR: '₹', USD: '$', EUR: '€', GBP: '£' };
const DEFAULT_CURRENCY = 'INR';

// One of CURRENCIES, or null for anything else (including nothing).
const currencyOf = (value) => {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return CURRENCIES.includes(code) ? code : null;
};

// What a person reads in: their saved currency, or rupees.
const userCurrency = (user) => currencyOf(user?.currency) ?? DEFAULT_CURRENCY;

// What a request's answer is written in: X-Currency, then the person's own, then rupees.
const requestCurrency = (req) =>
  currencyOf(typeof req?.get === 'function' ? req.get('X-Currency') : req?.headers?.['x-currency']) ??
  userCurrency(req?.user);

/**
 * "₹1,00,000", "$100,000", "€2,400": the symbol, then whole units, as the
 * app shows them. Indian grouping for rupees, the usual one for the others.
 */
const money = (amount, currency = DEFAULT_CURRENCY) => {
  const code = currencyOf(currency) ?? DEFAULT_CURRENCY;
  const value = Math.round(Number(amount) || 0);
  const digits = Math.abs(value).toLocaleString(code === 'INR' ? 'en-IN' : 'en-US', { maximumFractionDigits: 0 });
  return `${value < 0 ? '-' : ''}${SYMBOLS[code]}${digits}`;
};

module.exports = { CURRENCIES, SYMBOLS, DEFAULT_CURRENCY, currencyOf, userCurrency, requestCurrency, money };
