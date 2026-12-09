const crypto = require('crypto');
const mongoose = require('mongoose');
const env = require('../config/env');
const integrations = require('../integrations/store');
const ai = require('./ai.service');
const ApiError = require('../utils/ApiError');
const ReceiptScanLog = require('../models/ReceiptScanLog');
const walletService = require('./wallet.service');
const { textCostUsd } = require('../utils/openaiPrices');

/**
 * Bill scan (POST /expenses/receipt/scan): reads a photo of a bill and fills
 * the amount, a short title, the date and a category in, for the person to
 * check before they save the expense. One OpenAI call (Responses API, vision)
 * with Structured Outputs, on the same key as the trip planner.
 *
 * The photo is only ever in memory: shrunk, sent to OpenAI and dropped. It is
 * not stored here and OpenAI is asked not to keep it (store: false).
 *
 * Anything it cannot read is null, so a blurry photo or one that is not a bill
 * answers 200 with nulls and the app lets the person type it in. A bill in
 * another currency also gives amount null: an expense is in rupees.
 */

const TIMEOUT_MS = 25 * 1000;
const DEFAULT_MODEL = 'gpt-6.1-terra';
// The long side of the photo sent. Bills are long and the print is small, so
// more than a chat photo; still far below what a phone camera takes.
const MAX_SIDE = 2048;
const MAX_AMOUNT = 10_000_000;
const MAX_TITLE = 60;

// The keys the app knows (Rishi's list; utils/spendingRules has them all).
const CATEGORIES = ['food', 'shopping', 'travel', 'utilities', 'fun', 'health', 'education', 'stay', 'general'];

const nullable = (type) => ({ type: [type, 'null'] });
const SCHEMA = {
  type: 'object',
  properties: {
    amount: nullable('number'),
    currency: nullable('string'),
    title: nullable('string'),
    date: nullable('string'),
    category: { type: ['string', 'null'], enum: [...CATEGORIES, null] },
  },
  required: ['amount', 'currency', 'title', 'date', 'category'],
  additionalProperties: false,
};
const FORMAT = { type: 'json_schema', name: 'bill', strict: true, schema: SCHEMA };

const INSTRUCTIONS = `You read one photo of a bill or receipt, usually from India, and fill in what it says. Use null for anything the photo does not show clearly. Never guess.

- amount: the grand total that was paid, after taxes, service charge, discounts and round-off, as a plain number without currency signs or commas (1,180.00 is 1180). If there are several totals, the final amount payable. Null if no total can be read.
- currency: the ISO code of the currency the total is in: INR for ₹, Rs, Rs. or INR; USD for $; and so on. Null if the bill shows no currency.
- title: the shop, restaurant or service, short, as people would say it ("Starbucks", "Apollo Pharmacy", "Uber"), at most 40 characters. Not the address or the GST number. Null if no name is shown.
- date: the date of the bill as YYYY-MM-DD. Indian bills write the day first: 08/12/2026 is 2026-12-08. Null if there is no date or it cannot be read.
- category: one of food (restaurants, cafes, food delivery, groceries), shopping (clothes, electronics, general stores), travel (cabs, fuel, flights, trains, buses, tolls, parking), utilities (electricity, water, gas, mobile, internet), fun (movies, events, games, outings), health (pharmacy, doctor, hospital, lab tests), education (fees, books, courses), stay (hotels, homestays, rentals), general (anything else).

If the photo is not a bill or receipt at all, every field is null.`;

const refuseInTests = () => {
  throw new Error('No outside calls in tests: mock receiptScan.service outside.respond');
};

// Every call that leaves the server goes through here, so tests replace it.
const outside = {
  respond: env.nodeEnv === 'test' ? refuseInTests : (body) => ai.respondOnce(body, { timeoutMs: TIMEOUT_MS }),
};

const config = () => {
  const openai = integrations.openai();
  const perDay = Number(openai.receiptScansPerDay);
  return {
    apiKey: openai.apiKey,
    model: openai.assistantModel || DEFAULT_MODEL,
    perDay: Number.isFinite(perDay) && perDay >= 0 ? perDay : 30,
  };
};

const sharp = () => require('sharp');

// Upright (phones store the turn separately), at most MAX_SIDE, as JPEG.
const prepare = async (buffer) => {
  try {
    return await sharp()(buffer, { failOn: 'none' })
      .rotate()
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer();
  } catch {
    throw ApiError.badRequest('That photo could not be opened. Try another one.');
  }
};

const requestFor = (jpeg, model, userId) => ({
  model,
  instructions: INSTRUCTIONS,
  input: [
    {
      role: 'user',
      content: [
        { type: 'input_text', text: 'Read this bill.' },
        { type: 'input_image', image_url: `data:image/jpeg;base64,${jpeg.toString('base64')}`, detail: 'high' },
      ],
    },
  ],
  reasoning: { effort: 'low' },
  text: { verbosity: 'low', format: FORMAT },
  max_output_tokens: 3000,
  // Nothing about the bill is kept on OpenAI's side after the answer.
  store: false,
  // Lets OpenAI tell abusive accounts apart without learning who anyone is.
  safety_identifier: crypto.createHash('sha256').update(String(userId)).digest('hex'),
});

const round2 = (n) => Math.round(n * 100) / 100;

const amountOf = (raw, currency) => {
  const code = typeof currency === 'string' ? currency.trim().toUpperCase() : '';
  if (code && code !== 'INR') return null;
  const amount = Number(raw);
  if (raw === null || !Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) return null;
  return round2(amount);
};

const titleOf = (raw) => {
  if (typeof raw !== 'string') return null;
  const title = raw.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE).trim();
  return title || null;
};

// A real calendar date, from 2000 up to tomorrow (a bill is never from the future).
const dateOf = (raw, now = new Date()) => {
  if (typeof raw !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const [, y, m, d] = match.map(Number);
  const at = new Date(Date.UTC(y, m - 1, d));
  if (at.getUTCFullYear() !== y || at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d) return null;
  if (y < 2000 || at.getTime() > now.getTime() + 36 * 60 * 60 * 1000) return null;
  return raw.trim();
};

const categoryOf = (raw) => (CATEGORIES.includes(raw) ? raw : null);

// What OpenAI read, checked: only values the app can put in an expense.
const shape = (data, now) => ({
  amount: amountOf(data?.amount, data?.currency),
  title: titleOf(data?.title),
  date: dateOf(data?.date, now),
  category: categoryOf(data?.category),
});

const NOTHING = { amount: null, title: null, date: null, category: null };

const countToday = (userId) =>
  ReceiptScanLog.countDocuments({ user: userId, createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } });

/**
 * Reads one bill photo ({ buffer }) for `userId`. Resolves to { amount,
 * title, date, category }. Throws ApiError: 503 SCAN_UNAVAILABLE when OpenAI
 * is not set up or cannot be reached, 429 SCAN_LIMIT after the scans of a
 * day, 400 for a file that is not a photo, 402 NO_CREDITS when the person
 * cannot pay the Wallet price "Bill scan" (nothing is sent to OpenAI then).
 * The price is taken before OpenAI is asked and given back unless something
 * was read from the bill.
 */
const scan = async (userId, photo) => {
  const settings = config();
  if (!settings.apiKey) {
    throw new ApiError(503, 'Bill scan is not available right now. Type the amount in instead.', { code: 'SCAN_UNAVAILABLE' });
  }
  if ((await countToday(userId)) >= settings.perDay) {
    throw new ApiError(429, `You can scan ${settings.perDay} bills a day. Type this one in, or try again tomorrow.`, {
      code: 'SCAN_LIMIT',
      data: { limit: settings.perDay },
    });
  }

  const jpeg = await prepare(photo.buffer);
  const logId = new mongoose.Types.ObjectId();
  const chargeKey = `scan:${logId}`;
  await walletService.charge(userId, { feature: 'bill_scan', key: chargeKey, ref: String(logId) });

  const started = Date.now();
  const log = { _id: logId, user: userId, model: settings.model };
  try {
    const result = await outside.respond(requestFor(jpeg, settings.model, userId));
    const read = shape(result.data);
    Object.assign(log, {
      ok: Object.values(read).some((value) => value !== null),
      error: Object.values(read).every((value) => value === null) ? 'NOTHING_READ' : null,
      inputTokens: result.usage?.inputTokens ?? null,
      outputTokens: result.usage?.outputTokens ?? null,
      usd: textCostUsd(settings.model, result.usage),
      model: result.aiModel || settings.model,
    });
    return read;
  } catch (err) {
    if (!(err instanceof ai.AiError)) throw err;
    Object.assign(log, {
      error: err.kind,
      inputTokens: err.usage?.inputTokens ?? null,
      outputTokens: err.usage?.outputTokens ?? null,
      usd: err.usage ? textCostUsd(settings.model, err.usage) : null,
    });
    // Read but not usable (refused, cut short): nothing filled in, not an outage.
    if (['REFUSED', 'TRUNCATED', 'BAD_OUTPUT', 'EMPTY'].includes(err.kind)) return { ...NOTHING };
    console.error(`[receipt-scan] OpenAI call failed (${err.kind})`);
    throw new ApiError(503, 'Bill scan is not available right now. Type the amount in instead.', { code: 'SCAN_UNAVAILABLE' });
  } finally {
    if (!log.ok) await walletService.refundQuietly(chargeKey);
    log.ms = Date.now() - started;
    await ReceiptScanLog.create(log).catch((err) => console.error('[receipt-scan] log not saved:', err.message));
  }
};

module.exports = { outside, scan, shape, dateOf, requestFor, FORMAT, INSTRUCTIONS, CATEGORIES };
