const asyncHandler = require('../utils/asyncHandler');
const notificationService = require('../services/notification.service');
const pushService = require('../services/push.service');
const voipPush = require('../services/voipPush.service');
const chatAction = require('../services/chatAction.service');

const listNotifications = asyncHandler(async (req, res) => {
  const notifications = await notificationService.listForUser(req.user._id);
  res.json({ success: true, data: { notifications } });
});

const markRead = asyncHandler(async (req, res) => {
  const notification = await notificationService.markRead(req.params.notificationId, req.user._id);
  res.json({ success: true, data: { notification } });
});

const markAllRead = asyncHandler(async (req, res) => {
  await notificationService.markAllRead(req.user._id);
  res.json({ success: true, message: 'All notifications marked read' });
});

const deleteNotification = asyncHandler(async (req, res) => {
  await notificationService.remove(req.params.notificationId, req.user._id);
  res.json({ success: true, message: 'Notification cleared' });
});

const clearAll = asyncHandler(async (req, res) => {
  await notificationService.clearAll(req.user._id);
  res.json({ success: true, message: 'Notifications cleared' });
});

const registerPushToken = asyncHandler(async (req, res) => {
  await pushService.registerToken(req.user._id, req.body.token, { stacksChats: req.body.stacksChats === true });
  res.json({ success: true, message: 'Push token registered' });
});

const removePushToken = asyncHandler(async (req, res) => {
  await pushService.removeToken(req.user._id, req.body.token);
  res.json({ success: true, message: 'Push token removed' });
});

// An iPhone's PushKit token, so group calls ring it with the iPhone call screen.
const registerVoipToken = asyncHandler(async (req, res) => {
  await voipPush.registerToken(req.user._id, { token: req.body.token, pushToken: req.body.pushToken });
  res.json({ success: true, message: 'VoIP token registered' });
});

const removeVoipToken = asyncHandler(async (req, res) => {
  await voipPush.removeToken(req.user._id, req.body.token);
  res.json({ success: true, message: 'VoIP token removed' });
});

/**
 * Reply, Mark as read or Mute, pressed on a chat message's notification. The
 * Bearer token is the notification's own key (utils/chatActionToken.js), not a
 * session, so this one route sits ahead of `protect`.
 */
const chatActionPressed = asyncHandler(async (req, res) => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const data = await chatAction.perform(token, req.body);
  res.json({ success: true, data });
});

module.exports = {
  chatActionPressed,
  registerPushToken,
  removePushToken,
  registerVoipToken,
  removeVoipToken,
  listNotifications,
  markRead,
  markAllRead,
  deleteNotification,
  clearAll,
};
