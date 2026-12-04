import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { dark } from '../theme';

/**
 * The Android notification channel for the backup notifications of timers and
 * reminders (used only when the alarm module can't ring), so they play the
 * Daizo alarm tone (res/raw/splix_alarm.ogg from the alarm module) instead of
 * the phone's default sound. A channel's sound is fixed when it is created,
 * hence a channel of its own. iOS has no channels and gets "default" back.
 */
export const ALARM_CHANNEL_ID = 'daizo-alarm';

let ready = null;

export const alarmChannel = async () => {
  if (Platform.OS !== 'android') return 'default';
  ready =
    ready ??
    Notifications.setNotificationChannelAsync(ALARM_CHANNEL_ID, {
      name: 'Reminders and timers',
      importance: Notifications.AndroidImportance.MAX,
      sound: 'splix_alarm.ogg',
      vibrationPattern: [0, 500, 300, 500],
      lightColor: dark.accentGreen,
    })
      .then(() => ALARM_CHANNEL_ID)
      .catch(() => 'default');
  return ready;
};
