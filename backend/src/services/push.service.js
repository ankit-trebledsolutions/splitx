const env = require('../config/env');
const User = require('../models/User');
const Reminder = require('../models/Reminder');

// Expo's push service relays to FCM (Android) and APNs (iOS).
const EXPO_SEND_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';
const CHUNK_SIZE = 100; // Expo's per-request limit
const RECEIPT_DELAY_MS = 60 * 1000;
const MAX_TOKENS_PER_USER = 10;

const isExpoToken = (token) => /^Expo(nent)?PushToken\[[^\]]+\]$/.test(token);

const chunk = (items, size) => {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
};

// With push security on in Expo, a request without the project's access token
// is refused. Without a token set (env.expoAccessToken), none is sent.
const headers = () => ({
  Accept: 'application/json',
  'Content-Type': 'application/json',
  ...(env.expoAccessToken ? { Authorization: `Bearer ${env.expoAccessToken}` } : {}),
});

const post = async (url, body) => {
  const res = await fetch(url, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Expo push responded ${res.status}`);
  return (await res.json()).data;
};

/**
 * `armedBy` on a reminder says "this person's phone will ring by itself", and
 * that holds back the backup push at reminder time (reminderSweep.service). It
 * is only known to be true while the phone that said so is still theirs. When
 * a phone signs out, is replaced, or loses the app, the mark is cleared; the
 * next phone of theirs to sync sets it again.
 */
const forgetArmed = async (userIds) => {
  if (!userIds.length) return;
  await Reminder.updateMany(
    { armedBy: { $in: userIds } },
    { $pull: { armedBy: { $in: userIds } } },
    { timestamps: false }
  );
};

/**
 * A device belongs to whoever logged in on it last: the token is moved off any
 * other account so a shared phone never shows someone else's notifications.
 * stacksChats: the phone says it stacks chat messages itself (chatStackTokens).
 */
const registerToken = async (userId, token, { stacksChats = false } = {}) => {
  // A token this account has not had before means a new phone or a reinstall.
  const known = await User.exists({ _id: userId, pushTokens: token });
  const previousOwners = await User.find({ _id: { $ne: userId }, pushTokens: token }).distinct('_id');

  // With it goes that phone's VoIP token, if the other account had one (an iPhone).
  await User.updateMany(
    { _id: { $ne: userId }, $or: [{ pushTokens: token }, { chatStackTokens: token }] },
    { $pull: { pushTokens: token, chatStackTokens: token, voipTokens: { pushToken: token } } }
  );
  // Pull then push (Mongo can't do both on one field at once) so the token lands
  // at the end, and keep only the newest few devices.
  await User.updateOne({ _id: userId }, { $pull: { pushTokens: token } });
  await User.updateOne(
    { _id: userId },
    { $push: { pushTokens: { $each: [token], $slice: -MAX_TOKENS_PER_USER } } }
  );
  // Said again at every start, so an app updated to a build that stacks (or
  // back) is sent the right kind of chat push from then on.
  await User.updateOne(
    { _id: userId },
    stacksChats ? { $addToSet: { chatStackTokens: token } } : { $pull: { chatStackTokens: token } }
  );

  await forgetArmed(known ? previousOwners : [...previousOwners, userId]);
};

const removeToken = async (userId, token) => {
  // The same phone's VoIP token goes too (voipPush.service): signed out, an
  // iPhone must not ring for this account's calls.
  await User.updateOne(
    { _id: userId },
    { $pull: { pushTokens: token, chatStackTokens: token, voipTokens: { pushToken: token } } }
  );
  await forgetArmed([userId]);
};

const forgetTokens = async (tokens) => {
  if (!tokens.length) return;
  const owners = await User.find({ pushTokens: { $in: tokens } }).distinct('_id');
  await User.updateMany(
    { pushTokens: { $in: tokens } },
    { $pull: { pushTokens: { $in: tokens }, chatStackTokens: { $in: tokens } } }
  );
  await forgetArmed(owners);
};

// Expo reports uninstalled apps a little after sending; drop those tokens.
const checkReceipts = async (tokenByTicket) => {
  const dead = [];
  for (const ids of chunk([...tokenByTicket.keys()], 300)) {
    const receipts = await post(EXPO_RECEIPTS_URL, { ids });
    for (const [id, receipt] of Object.entries(receipts ?? {})) {
      if (receipt.status !== 'error') continue;
      if (receipt.details?.error === 'DeviceNotRegistered') dead.push(tokenByTicket.get(id));
      else console.error('Push receipt error:', receipt.details?.error ?? receipt.message);
    }
  }
  await forgetTokens(dead);
};

// A push the person sees, on the "default" channel the app creates.
// `categoryId` names a set of buttons the app has registered (a chat message's
// "Reply" and "Mark as read"); a phone that does not know it shows none.
// interruptionLevel (iPhone only): 'time-sensitive' breaks through Focus and
// a quiet Summary, for something due right now such as a reminder. iOS honours
// it only for an app with the Time Sensitive Notifications capability; without
// it the push still arrives as an ordinary one.
const visibleMessage = ({ title, body, data, categoryId, interruptionLevel }) => ({
  title,
  body,
  data,
  sound: 'default',
  priority: 'high',
  channelId: 'default',
  ...(categoryId ? { categoryId } : {}),
  ...(interruptionLevel ? { interruptionLevel } : {}),
});

// A push nobody sees: no title or body, so the phone hands it to the app's
// background task instead of the notification tray. The content-available flag
// is what makes iOS do the same; Expo has spelled it both ways over time and
// accepts either, so both are sent.
const silentMessage = ({ data }) => ({
  data,
  priority: 'high',
  contentAvailable: true,
  _contentAvailable: true,
});

// Sends these messages, each already addressed ({ to, ...message }), then
// drops the tokens of phones that no longer have the app.
const deliverAll = async (entries) => {
  const dead = [];
  const tokenByTicket = new Map();

  for (const batch of chunk(entries, CHUNK_SIZE)) {
    const tickets = await post(EXPO_SEND_URL, batch);
    tickets.forEach((ticket, i) => {
      const { to } = batch[i];
      if (ticket.status === 'ok') tokenByTicket.set(ticket.id, to);
      else if (ticket.details?.error === 'DeviceNotRegistered') dead.push(to);
      else console.error('Push ticket error:', ticket.details?.error ?? ticket.message);
    });
  }

  await forgetTokens(dead);

  if (tokenByTicket.size) {
    setTimeout(() => {
      checkReceipts(tokenByTicket).catch((err) =>
        console.error('Push receipt check failed:', err.message)
      );
    }, RECEIPT_DELAY_MS).unref();
  }
};

// Sends one message to these Expo tokens.
const deliver = (tokens, message) => deliverAll(tokens.map((to) => ({ to, ...message })));

const messageOf = ({ title, body, data = {}, categoryId, interruptionLevel }, { silent = false, ttl } = {}) => {
  const message = silent ? silentMessage({ data }) : visibleMessage({ title, body, data, categoryId, interruptionLevel });
  if (ttl !== undefined) message.ttl = ttl;
  return message;
};

/**
 * Sends one push to every device of the given users. Never throws: a push
 * failure must not fail (or slow down) the action that caused it.
 *
 * silent: deliver `data` to the app without showing anything (used to set or
 * drop reminder alarms on a phone whose app is closed).
 * ttl: seconds a phone that cannot be reached is still tried for, instead of
 * the push services' own weeks. For what is only worth having now, such as a
 * ringing call.
 * skipTokens: Expo tokens left out, because those phones are reached another
 * way (an iPhone rung for a call through Apple; see callRing.service).
 */
const sendToUsers = async (userIds, content, { silent = false, ttl, skipTokens } = {}) => {
  try {
    if (!userIds.length) return;
    const message = messageOf(content, { silent, ttl });
    const users = await User.find({ _id: { $in: userIds }, 'pushTokens.0': { $exists: true } })
      .select('pushTokens')
      .lean();
    const skip = new Set(skipTokens ?? []);
    const tokens = [...new Set(users.flatMap((u) => u.pushTokens))].filter(
      (token) => isExpoToken(token) && !skip.has(token)
    );
    if (!tokens.length) return;
    await deliver(tokens, message);
  } catch (err) {
    console.error('Push send failed:', err.message);
  }
};

/**
 * Like sendToUsers, but each person gets their own content: contentFor(userId)
 * returns it, or null to leave that person out. For pushes that carry
 * something only that person may hold (a chat message's reply token; see
 * utils/chatActionToken.js). Never throws.
 *
 * stackable: a chat message. Phones that stack chat messages themselves
 * (chatStackTokens) get it data-only, so it reaches the app even while it is
 * in the background; every other phone gets the usual titled push.
 */
const sendToEachUser = async (userIds, contentFor, options = {}) => {
  try {
    if (!userIds.length) return;
    const { stackable = false, ...sendOptions } = options;
    const users = await User.find({ _id: { $in: userIds }, 'pushTokens.0': { $exists: true } })
      .select('pushTokens chatStackTokens')
      .lean();
    const seen = new Set();
    const entries = [];
    for (const user of users) {
      const content = contentFor(String(user._id));
      if (!content) continue;
      const message = messageOf(content, sendOptions);
      const stacks = new Set(stackable ? user.chatStackTokens ?? [] : []);
      const quiet = stacks.size ? messageOf(content, { ...sendOptions, silent: true }) : null;
      for (const to of user.pushTokens) {
        if (!isExpoToken(to) || seen.has(to)) continue;
        seen.add(to);
        entries.push({ to, ...(stacks.has(to) ? quiet : message) });
      }
    }
    if (entries.length) await deliverAll(entries);
  } catch (err) {
    console.error('Push send failed:', err.message);
  }
};

/**
 * The same, to these Expo tokens only (each still belonging to an account:
 * one that has been signed out of is not sent to). Never throws.
 */
const sendToTokens = async (tokens, content, options = {}) => {
  try {
    const wanted = [...new Set(tokens)].filter(isExpoToken);
    if (!wanted.length) return;
    const owners = await User.find({ pushTokens: { $in: wanted } }).select('pushTokens').lean();
    const owned = new Set(owners.flatMap((u) => u.pushTokens));
    const live = wanted.filter((token) => owned.has(token));
    if (!live.length) return;
    await deliver(live, messageOf(content, options));
  } catch (err) {
    console.error('Push send failed:', err.message);
  }
};

module.exports = { isExpoToken, registerToken, removeToken, sendToUsers, sendToEachUser, sendToTokens };
