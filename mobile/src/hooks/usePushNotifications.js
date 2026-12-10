import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import * as Notifications from 'expo-notifications';
import { registerForPush, routeForPush } from '../utils/pushNotifications';
import {
  addChatOpenListener,
  connectChatNotifications,
  handleChatAction,
  registerChatCategory,
  takeChatRoute,
} from '../utils/chatNotifications';

/**
 * Registers this device for pushes once a user is signed in, and opens the
 * right screen when a push is tapped — including the tap that cold-starts the
 * app. `ready` must only be true once the signed-in navigator is mounted.
 */
const usePushNotifications = ({ userId, ready }) => {
  const navigation = useNavigation();
  const response = Notifications.useLastNotificationResponse();
  const handledId = useRef(null);

  useEffect(() => {
    if (!userId) return;
    registerForPush();
    // Android: where the buttons on a stacked chat notification send their presses.
    connectChatNotifications();
  }, [userId]);

  // Android: a tap on a stacked chat notification (shown by the phone itself,
  // so it does not come through expo-notifications' response above). Asked at
  // start, when the app comes back to the front, and when the phone says so.
  useEffect(() => {
    if (!ready) return undefined;
    const follow = () => {
      const route = takeChatRoute();
      if (route) navigation.navigate(...route);
    };
    follow();
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') follow();
    });
    const opens = addChatOpenListener(follow);
    return () => {
      appState.remove();
      opens.remove();
    };
  }, [ready, navigation]);

  // "Reply" and "Mark as read" on a chat message's notification, pressed
  // while the app is running. (Pressed while it is not: reminderPushTask.)
  useEffect(() => {
    if (!userId) return undefined;
    registerChatCategory();
    const listener = Notifications.addNotificationResponseReceivedListener((pressed) => {
      handleChatAction(pressed);
    });
    return () => listener.remove();
  }, [userId]);

  useEffect(() => {
    if (!ready || !response) return;
    if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;

    const { identifier, content } = response.notification.request;
    if (handledId.current === identifier) return;
    handledId.current = identifier;

    navigation.navigate(...routeForPush(content));
  }, [ready, response, navigation]);
};

export default usePushNotifications;
