const User = require('../models/User');
const apns = require('./apns.client');

/**
 * iPhones that ring for a group call like a phone call.
 *
 * The app on an iPhone hands the server a PushKit (VoIP) token once someone is
 * signed in. A VoIP push to it wakes the app, even one that was swiped away,
 * and the app shows the iPhone's own call screen (CallKit). Expo's push service
 * cannot send that kind of push, so it goes straight to Apple (apns.client).
 *
 * Each token is kept with the same phone's Expo token: that phone then gets
 * no call pushes through Expo (callRing.service), only these. Android phones,
 * and iPhones with an older app, have no VoIP token and are rung as before.
 */

const MAX_TOKENS_PER_USER = 10;

// PushKit tokens are 32 bytes, written as hex; Apple says the length may grow.
const isVoipToken = (token) => typeof token === 'string' && /^[0-9a-f]{64,200}$/i.test(token);

// Apple's answers that mean the token will never work again.
const DEAD = new Set(['Unregistered', 'ExpiredToken', 'DeviceTokenNotForTopic']);

// Refusals that are about the server's set-up, not the phone: said in the log,
// at most once a minute each, never with the token.
const LOG_EVERY_MS = 60 * 1000;
const lastLogged = new Map();
const logRefusal = (reason, now = Date.now()) => {
  if (now - (lastLogged.get(reason) ?? 0) < LOG_EVERY_MS) return;
  lastLogged.set(reason, now);
  console.error(`VoIP push not delivered: Apple said ${reason}`);
};

/**
 * A phone belongs to whoever signed in on it last: its token is taken off any
 * other account, so a shared iPhone never rings for someone who signed out.
 * One entry per phone: an older token from the same phone (the same Expo
 * token) goes too.
 */
const registerToken = async (userId, { token, pushToken } = {}) => {
  const voip = String(token).toLowerCase();
  await User.updateMany({ 'voipTokens.token': voip }, { $pull: { voipTokens: { token: voip } } });
  if (pushToken) {
    await User.updateMany({ 'voipTokens.pushToken': pushToken }, { $pull: { voipTokens: { pushToken } } });
  }
  await User.updateOne(
    { _id: userId },
    {
      $push: {
        voipTokens: { $each: [{ token: voip, ...(pushToken ? { pushToken } : {}) }], $slice: -MAX_TOKENS_PER_USER },
      },
    }
  );
};

const removeToken = async (userId, token) => {
  await User.updateOne({ _id: userId }, { $pull: { voipTokens: { token: String(token).toLowerCase() } } });
};

const forgetTokens = async (tokens) => {
  if (!tokens.length) return;
  await User.updateMany({ 'voipTokens.token': { $in: tokens } }, { $pull: { voipTokens: { token: { $in: tokens } } } });
};

const rememberEnvironment = (token, environment) =>
  User.updateMany(
    { 'voipTokens.token': token },
    { $set: { 'voipTokens.$[entry].environment': environment } },
    { arrayFilters: [{ 'entry.token': token }] }
  );

/**
 * The iPhones of these people that can be rung with a VoIP push:
 * [{ userId, token, pushToken, environment }]. Empty, without asking the
 * database, while no Apple push key is set up: every phone is then rung
 * through Expo, exactly as before.
 */
const devicesOf = async (userIds) => {
  if (!userIds.length || !apns.isConfigured()) return [];
  const users = await User.find({ _id: { $in: userIds }, 'voipTokens.0': { $exists: true } })
    .select('voipTokens')
    .lean();
  return users.flatMap((user) =>
    (user.voipTokens ?? [])
      .filter((entry) => isVoipToken(entry.token))
      .map((entry) => ({
        userId: String(user._id),
        token: entry.token,
        pushToken: entry.pushToken || null,
        environment: entry.environment || null,
      }))
  );
};

/**
 * Sends one push to one phone. Resolves to 'sent', 'dead' (the token is no
 * good and is dropped) or 'failed' (Apple could not be asked, or refused for a
 * reason that is not the phone's).
 */
const deliverOne = async (device, payload, expiresAt, cfg) => {
  const first = await apns.send(
    { token: device.token, payload, expiresAt, environment: device.environment || undefined },
    cfg
  );
  if (first.ok) return 'sent';

  // A token Apple does not know where it was sent may be from the other kind
  // of build (run from Xcode, or TestFlight / App Store). Asked there once.
  if (first.reason === 'BadDeviceToken' && !device.environment) {
    const second = await apns.send(
      { token: device.token, payload, expiresAt, environment: apns.otherEnvironment(first.environment) },
      cfg
    );
    if (second.ok) {
      await rememberEnvironment(device.token, second.environment).catch(() => {});
      return 'sent';
    }
    if (second.reason === 'BadDeviceToken' || DEAD.has(second.reason)) return 'dead';
    logRefusal(second.reason);
    return 'failed';
  }
  if (first.reason === 'BadDeviceToken' || DEAD.has(first.reason)) return 'dead';
  logRefusal(first.reason);
  return 'failed';
};

/**
 * A call's ring or end, as a VoIP push, to each of these devices (from
 * devicesOf). `data` is what every other phone is sent too (callRing.service);
 * the iPhone app reads it from the push as it is. `expiresAt` (epoch ms) is
 * when Apple stops trying a phone it cannot reach.
 *
 * Never throws. Resolves to { sent, failed }: the devices reached, and those
 * that could not be, which the caller rings through Expo instead. Tokens Apple
 * calls dead are dropped.
 */
const sendCall = async (devices, data, { expiresAt }) => {
  const result = { sent: [], failed: [] };
  try {
    const cfg = apns.config();
    if (!devices.length) return result;
    if (!cfg) return { sent: [], failed: [...devices] };

    const outcomes = await Promise.all(devices.map((device) => deliverOne(device, data, expiresAt, cfg)));
    const dead = [];
    outcomes.forEach((outcome, i) => {
      if (outcome === 'sent') {
        result.sent.push(devices[i]);
        return;
      }
      // Not reached: rung through Expo instead, like a phone without a VoIP
      // token (a dead one may belong to an app reinstalled from an older build).
      result.failed.push(devices[i]);
      if (outcome === 'dead') dead.push(devices[i].token);
    });
    await forgetTokens(dead);
  } catch (err) {
    console.error('VoIP push failed:', err.message);
  }
  return result;
};

module.exports = { MAX_TOKENS_PER_USER, isVoipToken, registerToken, removeToken, devicesOf, sendCall };
