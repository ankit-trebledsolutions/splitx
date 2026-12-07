const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../models/User');
const integrations = require('../integrations/store');

/**
 * Buying credits (Daizo Step 10). The app buys a credit pack through
 * RevenueCat; RevenueCat tells this server with a webhook, and only then are
 * credits added. Nothing the app sends can add credits.
 *
 * The app must sign in to RevenueCat with the person's Daizo id
 * (Purchases.logIn(user._id)), which comes back here as app_user_id.
 */

// "daizo_credits_100=100, daizo_credits_500=550" -> Map(product -> credits).
const packsOf = (text) => {
  const packs = new Map();
  for (const part of String(text ?? '').split(',')) {
    const match = /^\s*([A-Za-z0-9._:-]{1,100})\s*=\s*(\d{1,6})\s*$/.exec(part);
    if (match && Number(match[2]) > 0) packs.set(match[1], Number(match[2]));
  }
  return packs;
};

const config = () => {
  const values = integrations.revenuecat();
  return {
    webhookAuth: values.webhookAuth || '',
    packs: packsOf(values.packs),
    acceptSandbox: Number(values.acceptSandbox ?? 1) === 1,
  };
};

const isConfigured = () => Boolean(config().webhookAuth);

const digest = (value) => crypto.createHash('sha256').update(String(value ?? '')).digest();

// The Authorization header RevenueCat sends, compared without leaking timing.
// "Bearer <value>" is accepted too, in case it was entered that way.
const isGenuine = (header) => {
  const { webhookAuth } = config();
  if (!webhookAuth || !header) return false;
  const sent = String(header).trim();
  const candidates = [sent, sent.replace(/^Bearer\s+/i, '')];
  return candidates.some((value) => crypto.timingSafeEqual(digest(value), digest(webhookAuth)));
};

// The Daizo account a purchase belongs to: the first of RevenueCat's ids for
// that customer that is a live account here.
const ownerOf = async (event) => {
  const ids = [event.app_user_id, event.original_app_user_id, ...(event.aliases ?? [])].filter(
    (id) => typeof id === 'string' && mongoose.isValidObjectId(id) && /^[a-f\d]{24}$/i.test(id)
  );
  for (const id of [...new Set(ids)]) {
    // eslint-disable-next-line no-await-in-loop
    const user = await User.findOne({ _id: id, deletedAt: { $exists: false } }).select('_id').lean();
    if (user) return user;
  }
  return null;
};

const STORES = { APP_STORE: 'App Store', PLAY_STORE: 'Google Play', TEST_STORE: 'RevenueCat test store' };

/**
 * Handles one webhook body. Resolves to what was done, for the log and the
 * answer: { result: 'credited' | 'refunded' | 'ignored', reason?, credits? }.
 * Every answer is a 200 to RevenueCat once the header is genuine, so an event
 * we choose to ignore is not sent again and again.
 */
const handle = async (body, wallet = require('./wallet.service')) => {
  const event = body?.event;
  if (!event || typeof event !== 'object') return { result: 'ignored', reason: 'no event' };
  const { type } = event;
  if (type === 'TEST') return { result: 'ignored', reason: 'test event' };

  const isPurchase = type === 'NON_RENEWING_PURCHASE' || type === 'INITIAL_PURCHASE' || type === 'REFUND_REVERSED';
  const isRefund = type === 'CANCELLATION' && event.cancel_reason === 'CUSTOMER_SUPPORT';
  if (!isPurchase && !isRefund) return { result: 'ignored', reason: `${type} is not about credits` };

  const { packs, acceptSandbox } = config();
  const productId = String(event.product_id ?? '');
  const credits = packs.get(productId);
  if (!credits) {
    console.warn(`[revenuecat] ${type} for product "${productId}", which is not a credit pack in the admin panel`);
    return { result: 'ignored', reason: 'not a credit pack' };
  }
  if (event.environment === 'SANDBOX' && !acceptSandbox) {
    return { result: 'ignored', reason: 'test purchases are switched off' };
  }
  const transactionId = event.transaction_id || event.id;
  if (!transactionId) return { result: 'ignored', reason: 'no transaction id' };

  const user = await ownerOf(event);
  if (!user) {
    console.warn(`[revenuecat] ${type} ${transactionId}: no Daizo account for app_user_id "${event.app_user_id}"`);
    return { result: 'ignored', reason: 'no such account' };
  }

  const where = STORES[event.store] ?? event.store ?? 'store';
  const test = event.environment === 'SANDBOX' ? ' (test purchase)' : '';
  if (isRefund) {
    await wallet.takeBackPurchase(user._id, {
      transactionId,
      credits,
      note: `${where} refunded ${productId}${test}`,
    });
    console.log(`[revenuecat] took back ${credits} credits from ${user._id} (${transactionId})`);
    return { result: 'refunded', credits };
  }
  // A reversed refund is the purchase again, under its own key.
  const key = type === 'REFUND_REVERSED' ? `${transactionId}:reversed` : transactionId;
  await wallet.addPurchase(user._id, { transactionId: key, credits, note: `${where}: ${productId}${test}` });
  console.log(`[revenuecat] added ${credits} credits to ${user._id} (${transactionId}${test})`);
  return { result: 'credited', credits };
};

module.exports = { packsOf, config, isConfigured, isGenuine, ownerOf, handle };
