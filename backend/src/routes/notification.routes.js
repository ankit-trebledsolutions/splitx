const { Router } = require('express');
const { z } = require('zod');
const validate = require('../middleware/validate');
const { protect } = require('../middleware/auth');
const controller = require('../controllers/notification.controller');
const { isExpoToken } = require('../services/push.service');
const { isVoipToken } = require('../services/voipPush.service');

const router = Router();

// The buttons on a chat message's notification. Authorised by the key that
// notification carries, not by a session, so it comes before `protect`.
const chatActionSchema = {
  body: z
    .object({
      action: z.enum(['reply', 'read', 'mute', 'delivered']),
      text: z.string().trim().min(1, 'Message cannot be empty').max(2000).optional(),
    })
    .refine((body) => body.action !== 'reply' || body.text, { message: 'Message cannot be empty' }),
};
router.post('/chat-action', validate(chatActionSchema), controller.chatActionPressed);

router.use(protect);

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const notificationParams = { params: z.object({ notificationId: objectId }) };

const pushTokenSchema = {
  body: z.object({ token: z.string().max(200).refine(isExpoToken, 'Invalid Expo push token') }),
};
// stacksChats: this phone shows chat messages stacked, from data-only pushes.
const registerPushTokenSchema = {
  body: pushTokenSchema.body.extend({ stacksChats: z.boolean().optional() }),
};

router.post('/push-token', validate(registerPushTokenSchema), controller.registerPushToken);
router.delete('/push-token', validate(pushTokenSchema), controller.removePushToken);

// iPhones: the PushKit token that lets a group call ring with the iPhone call
// screen, and the same phone's Expo token (which then gets no call pushes).
const voipToken = z.string().max(200).refine(isVoipToken, 'Invalid VoIP token');
router.post(
  '/voip-token',
  validate({
    body: z.object({
      token: voipToken,
      pushToken: z.string().max(200).refine(isExpoToken, 'Invalid Expo push token').optional(),
    }),
  }),
  controller.registerVoipToken
);
router.delete('/voip-token', validate({ body: z.object({ token: voipToken }) }), controller.removeVoipToken);

router.get('/', controller.listNotifications);
router.patch('/read-all', controller.markAllRead);
router.patch('/:notificationId/read', validate(notificationParams), controller.markRead);
router.delete('/:notificationId', validate(notificationParams), controller.deleteNotification);
router.delete('/', controller.clearAll);

module.exports = router;
