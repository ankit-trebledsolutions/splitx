const jwt = require('jsonwebtoken');
const env = require('../config/env');

/**
 * The key a chat message's notification carries on an Android phone, so that
 * its Reply, Mark as read and Mute buttons work while the app is closed (the
 * phone has no JavaScript running then, and no way to read the session).
 *
 *   { sub, purpose: 'chat-action', kind: 'chat' | 'dm', target }
 *
 * It opens nothing but POST /notifications/chat-action, and only for the one
 * group (kind 'chat') or direct chat (kind 'dm') named in `target`. It is not
 * an app session: isAppSession (utils/sessionToken.js) refuses anything with a
 * `purpose`. A week is long enough for a notification left on the phone.
 */
const PURPOSE = 'chat-action';
const LIFETIME = '7d';
const KINDS = ['chat', 'dm'];

const sign = (userId, kind, target) =>
  jwt.sign({ sub: String(userId), purpose: PURPOSE, kind, target: String(target) }, env.jwtSecret, {
    expiresIn: LIFETIME,
  });

// The payload, or null for anything that is not a live chat-action token.
const verify = (token) => {
  let payload;
  try {
    payload = jwt.verify(token, env.jwtSecret);
  } catch {
    return null;
  }
  if (payload?.purpose !== PURPOSE || !KINDS.includes(payload.kind)) return null;
  if (!/^[a-f\d]{24}$/i.test(String(payload.sub)) || !/^[a-f\d]{24}$/i.test(String(payload.target))) return null;
  return payload;
};

// What the phone groups a chat's notifications under: one stack per chat.
const chatKey = (kind, target) => `${kind === 'dm' ? 'd' : 'g'}:${target}`;

module.exports = { sign, verify, chatKey };
