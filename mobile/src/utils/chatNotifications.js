import * as Notifications from 'expo-notifications';
import client from '../api/client';

/**
 * A chat message's notification, with "Reply" and "Mark as read" on it.
 *
 * The server sends a group message as { type: 'chat', groupId, messageId } and
 * a direct one as { type: 'dm', conversationId }, both with the category named
 * here. The two buttons do their work without opening the app:
 *   Reply         a text box on the notification; what is typed is sent
 *   Mark as read  the chat is marked read, and the notification goes
 *
 * A press reaches this file two ways: through the listener while the app's
 * JavaScript is running (usePushNotifications), and through the background
 * task when it is not (reminderPushTask). Sometimes both, so each press is
 * remembered and done once.
 */
export const CHAT_CATEGORY = 'chat-message';
const REPLY = 'reply';
const READ = 'read';

// Tell the phone which buttons the category has. Safe to repeat.
export const registerChatCategory = async () => {
  try {
    await Notifications.setNotificationCategoryAsync(CHAT_CATEGORY, [
      {
        identifier: REPLY,
        buttonTitle: 'Reply',
        textInput: { submitButtonTitle: 'Send', placeholder: 'Message' },
        options: { opensAppToForeground: false },
      },
      {
        identifier: READ,
        buttonTitle: 'Mark as read',
        options: { opensAppToForeground: false },
      },
    ]);
  } catch (err) {
    console.warn('Chat notification buttons not set:', err.message);
  }
};

const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

// The data the server sent with a notification. Usually an object already;
// in the background task Android hands over the push as it came, JSON text.
const dataOfNotification = (notification) => {
  const request = notification?.request;
  const direct = request?.content?.data;
  if (direct?.type) return direct;
  const carried = request?.trigger?.remoteMessage?.data ?? request?.trigger?.payload;
  if (carried?.type) return carried;
  const text = carried?.body ?? direct?.body ?? direct?.dataString;
  return typeof text === 'string' ? parse(text) : null;
};

const isChat = (data) => (data?.type === 'chat' && data.groupId) || (data?.type === 'dm' && data.conversationId);

// Presses already acted on (see the top of the file). Small and short-lived.
const done = new Set();

const tellNotSent = (data) =>
  Notifications.scheduleNotificationAsync({
    content: {
      title: data.groupName || 'Message not sent',
      body: 'Your reply could not be sent. Open the chat to try again.',
      data,
    },
    trigger: null,
  }).catch(() => {});

/**
 * Does what a pressed "Reply" or "Mark as read" asks. Resolves true when the
 * press was one of those (handled or already handled), false for any other
 * press, such as a tap on the notification itself.
 */
export const handleChatAction = async (response) => {
  const action = response?.actionIdentifier;
  if (action !== REPLY && action !== READ) return false;
  const data = dataOfNotification(response.notification);
  if (!isChat(data)) return false;

  const identifier = response.notification?.request?.identifier;
  const key = `${identifier}|${action}|${response.userText ?? ''}`;
  if (done.has(key)) return true;
  done.add(key);
  if (done.size > 50) done.delete(done.values().next().value);

  try {
    if (action === REPLY) {
      const text = (response.userText ?? '').trim();
      if (text) {
        if (data.type === 'chat') await client.post(`/groups/${data.groupId}/messages`, { text: text.slice(0, 2000) });
        else await client.post(`/conversations/${data.conversationId}/messages`, { text: text.slice(0, 2000) });
      }
    }
    // Replying reads the chat too.
    if (data.type === 'chat') await client.post(`/groups/${data.groupId}/messages/read`).catch(() => {});
  } catch (err) {
    console.warn('Chat notification action failed:', err.message);
    if (action === REPLY) await tellNotSent(data);
  }

  // Android leaves a notification up after one of its buttons is pressed.
  if (identifier) await Notifications.dismissNotificationAsync(identifier).catch(() => {});
  return true;
};

/**
 * Takes down the notifications of a chat that is now on screen: its messages
 * have been seen. Pass { groupId } or { conversationId }.
 */
export const clearChatNotifications = async ({ groupId, conversationId }) => {
  try {
    const shown = await Notifications.getPresentedNotificationsAsync();
    await Promise.all(
      shown
        .filter((notification) => {
          const data = dataOfNotification(notification);
          if (groupId) return data?.type === 'chat' && String(data.groupId) === String(groupId);
          return data?.type === 'dm' && String(data.conversationId) === String(conversationId);
        })
        .map((notification) => Notifications.dismissNotificationAsync(notification.request.identifier))
    );
  } catch {
    // They stay until swiped away.
  }
};
