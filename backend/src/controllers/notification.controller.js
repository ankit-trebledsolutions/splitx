const asyncHandler = require('../utils/asyncHandler');
const notificationService = require('../services/notification.service');
const pushService = require('../services/push.service');
const voipPush = require('../services/voipPush.service');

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
  await pushService.registerToken(req.user._id, req.body.token);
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

module.exports = {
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
