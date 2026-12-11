const User = require('../models/User');
const ApiError = require('../utils/ApiError');
const chatActionToken = require('../utils/chatActionToken');
const { issuedBeforeReset } = require('../utils/sessionToken');
const messageService = require('./message.service');
const directService = require('./direct.service');
const groupService = require('./group.service');

/**
 * The buttons on a chat message's notification, pressed on an Android phone
 * whose app may be closed (see utils/chatActionToken.js for the key it sends).
 *
 *   reply  sends `text` to that chat as the person, and reads the chat
 *   read   marks the group's chat read (a direct chat keeps no read marks)
 *   mute   mutes the group for them; a direct chat cannot be muted
 *   delivered  sent by the phone itself when it shows the notification: the
 *          group's messages have reached it (two grey ticks); a direct chat
 *          keeps no ticks
 *
 * The same checks as a signed-in request apply: the account must still exist,
 * not be blocked, and not have had its sessions reset since the key was made.
 * Membership is checked again by the service that does the work, so a person
 * who has left the group can no longer write to it from an old notification.
 */
const perform = async (token, { action, text }) => {
  const key = chatActionToken.verify(token);
  if (!key) throw ApiError.unauthorized('Invalid or expired token');

  const user = await User.findById(key.sub);
  if (!user) throw ApiError.unauthorized('User no longer exists');
  if (issuedBeforeReset(key, user)) throw ApiError.unauthorized('Your session has ended. Please sign in again.');
  if (user.isActive === false) {
    throw new ApiError(403, 'Your account has been blocked by an administrator.', { code: 'ACCOUNT_SUSPENDED' });
  }

  if (key.kind === 'dm') {
    if (action === 'mute') throw ApiError.badRequest('Direct chats cannot be muted');
    if (action === 'reply') {
      const message = await directService.sendMessage(user._id, key.target, text);
      return { action, messageId: String(message._id) };
    }
    // Nothing is stored for "read" in a direct chat; the check above is all.
    await directService.getConversationFor(key.target, user._id);
    return { action };
  }

  if (action === 'delivered') {
    return { action, ...(await messageService.markDelivered(user._id, key.target)) };
  }
  if (action === 'mute') {
    await groupService.setMuted(key.target, user._id, true);
    return { action, muted: true };
  }
  if (action === 'reply') {
    const message = await messageService.sendMessage(user._id, key.target, text);
    await messageService.markRead(user._id, key.target);
    return { action, messageId: String(message._id) };
  }
  return { action, ...(await messageService.markRead(user._id, key.target)) };
};

module.exports = { perform };
