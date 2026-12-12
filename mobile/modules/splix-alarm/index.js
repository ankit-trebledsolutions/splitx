import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

/**
 * What rings on this phone: android/src/main/java/expo/modules/splixalarm, and
 * on iOS ios/SplixAlarmModule.swift (reminder alarms through AlarmKit, iOS 26+;
 * group calls through CallKit and VoIP pushes, every iOS version).
 *
 * The default export, for reminder alarms, is null below iOS 26 and on a build
 * made before this module existed. SplixCalls, for group calls, is null on a
 * build from before calls rang. Callers check for that and fall back to
 * ordinary notifications. The app talks to it from two places only:
 * src/utils/reminderAlarms.js and src/utils/incomingCalls.js.
 *
 * Reminder alarms
 *
 *   getPermissions()      Android: { notifications, exactAlarm, exactAlarmIsSetting, fullScreen, fullScreenIsSetting }
 *                         iOS: { alarmKit, alarmKitCanAsk }
 *   requestAuthorization() iOS only: the "Allow alarms?" popup; resolves to whether it is allowed
 *   openSettings(kind)    'exactAlarm' | 'fullScreen' | 'notifications' | 'app'
 *   sync(alarms)          hold exactly these alarms; resolves to the ids now waiting
 *   upsert(alarm)         set or move one
 *   remove(id)            drop one
 *   clear()               drop everything, and stop ringing for calls (sign-out)
 *   getScheduled()        what is waiting to ring
 *   getRinging()          the alarm ringing now, or null
 *   stopRinging()
 *   showRinging()         put the alarm screen in front, if one is ringing
 *   takeOpen()            where an alarm asked the app to go, once
 *   addListener('onAlarmEvent', ({ type, reason, alarm }) => {})
 *                         type: 'fired' | 'stopped' | 'open'
 *
 * An alarm is { id, fireAt, title, body, groupId, groupName, taskId, sound,
 * repeatMs, repeatUntil }, with times in epoch milliseconds. `sound` names a
 * file in android/src/main/res/raw (see AlarmSound.kt).
 *
 * Incoming group calls (missing on a build from before calls rang: check for
 * the function). The ringing itself needs no JavaScript; it starts from the
 * server's push.
 *
 *   setSignedIn()             calls may ring for the person signed in
 *   setSignedOut()            iOS: nothing rings until setSignedIn (clear() does it too)
 *   getVoipToken()            iOS: this phone's VoIP push token for the server, or null
 *   showIncomingCall(call)    a ring that arrived over the socket
 *   endIncomingCall(groupId, at)
 *   getIncomingCall()         the call ringing now, or null
 *   showRingingCall()         put the call screen in front, if one is ringing
 *   takeAnsweredCall()        the call the person accepted, to join; once
 *   takeCallOpen()            the missed call that was tapped, to open its group; once
 *   setActiveCall(groupId)    which call the person is in (null for none)
 *   addListener('onCallEvent', ({ type, reason, call }) => {})
 *                             type: 'ringing' | 'stopped' | 'open',
 *                             and on iOS 'voipToken' ({ token }) when Apple hands out a new one
 *
 * A call is { groupId, groupName, callerId, callerName, video, at }: `video`
 * is null when the caller's app did not say, `at` is when the server sent the
 * ring, in epoch milliseconds.
 *
 * Chat notifications, Android only (missing on a build from before they were
 * stacked: check for the function). One notification per chat, built on the
 * phone from the server's push, with Reply, Mark as read and Mute that work
 * with the app closed (ChatNotifications.kt).
 *
 *   setChatApi(url)        the API's address (".../api/v1"), for those buttons
 *   clearChat(chatKey)     a chat is on screen: 'g:<groupId>' or 'd:<conversationId>'
 *   takeChatOpen()         the chat whose notification was tapped; once
 *                          { type: 'chat', groupId } | { type: 'dm', conversationId } | null
 *   addListener('onChatEvent', ({ type, chat }) => {})   type: 'open'
 *
 * The caller's ring-back tone, Android only (missing on a build from before
 * it: check for the function). The "ring ring" while the group is being rung,
 * made on the phone and played as an in-call tone (Ringback.kt). iOS plays a
 * sound file instead (src/utils/ringback.js).
 *
 *   startRingback()        start it; nothing happens if it is already on
 *   stopRingback()
 */
const native = requireOptionalNativeModule('SplixAlarm');

// On iOS the module is in every build, but AlarmKit only exists from iOS 26.
export default Platform.OS === 'ios' && native && !native.isSupported ? null : native;

// Group calls, on both platforms. The module is older than calls, so its
// presence is not enough: the functions are checked for.
export const SplixCalls = native && typeof native.showIncomingCall === 'function' ? native : null;

// Stacked chat notifications (Android). Older builds show chat pushes the
// ordinary way and have none of this.
export const SplixChats =
  Platform.OS === 'android' && native && typeof native.clearChat === 'function' ? native : null;

// The caller's ring-back tone (Android). Older builds have none.
export const SplixRingback =
  Platform.OS === 'android' && native && typeof native.startRingback === 'function' ? native : null;
