package expo.modules.splixalarm

import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

/**
 * Where every push reaches the app. It takes the ones about a group call and
 * rings (or stops ringing) for them right here, with no JavaScript involved,
 * so the phone rings within a moment of the push even when the app is closed.
 *
 * Chat messages are shown here too, stacked one notification per chat with
 * Reply, Mark as read and Mute on it (ChatNotifications). Only those from a
 * server that sends what stacking needs; others are left to expo-notifications.
 *
 * Everything else is handed on untouched to expo-notifications, whose service
 * this one extends and stands in front of (a higher priority in the manifest):
 * it shows the notification, runs the app's background task, and looks after
 * the push token exactly as before.
 */
class SplixMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val signal = try {
      CallSignal.fromPush(remoteMessage.data)
    } catch (_: Exception) {
      // Whatever it is, it is not a call this version can read.
      null
    }
    when (signal) {
      is CallSignal.Ring -> CallCenter.ring(applicationContext, signal.call)
      is CallSignal.End -> CallCenter.end(applicationContext, signal.groupId, signal.at)
      null -> if (!showChat(remoteMessage)) super.onMessageReceived(remoteMessage)
    }
  }

  // True when it was a chat message and is now on screen in its chat's notification.
  private fun showChat(remoteMessage: RemoteMessage): Boolean {
    val push = try {
      ChatPush.fromPush(remoteMessage.data)
    } catch (_: Exception) {
      null
    } ?: return false
    val shown = try {
      ChatNotifications.show(applicationContext, push)
    } catch (_: Exception) {
      // Shown the old way rather than lost.
      false
    }
    // The message is on this phone now: its sender's one grey tick becomes two
    // (backend chatAction "delivered"). Group chats only: direct chats keep no
    // ticks. Best effort, and after the notification is up, so it never waits.
    if (push.isGroup) {
      try {
        ChatApi.press(applicationContext, push.actionToken, "delivered", null)
      } catch (_: Exception) {
        // The app marks it delivered anyway the next time it connects.
      }
    }
    return shown
  }
}
