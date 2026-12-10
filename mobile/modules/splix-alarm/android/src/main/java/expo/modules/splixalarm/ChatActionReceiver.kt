package expo.modules.splixalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.RemoteInput
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * The buttons on a chat's notification (ChatNotifications), and the
 * notification being swiped away. They work with the app closed: the server is
 * told directly, with the key the chat's last push carried. Each call is quick
 * and given only a few seconds, the time Android allows a receiver.
 */
class ChatActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val app = context.applicationContext
    val chatKey = intent.getStringExtra(EXTRA_CHAT) ?: return
    when (intent.action) {
      ACTION_DISMISSED -> ChatNotifications.cancel(app, chatKey)

      ACTION_REPLY -> {
        val text = RemoteInput.getResultsFromIntent(intent)
          ?.getCharSequence(KEY_TEXT)
          ?.toString()
          ?.trim()
          ?.take(MAX_REPLY)
          .orEmpty()
        if (text.isEmpty()) {
          // Android shows a spinner until the notification is posted again.
          ChatNotifications.redraw(app, chatKey)
          return
        }
        val thread = ChatNotifications.showReply(app, chatKey, text) ?: return
        call(app, thread, "reply", text) { sent ->
          if (!sent) ChatNotifications.replyFailed(app, chatKey, text)
        }
      }

      ACTION_READ -> {
        val thread = ChatNotifications.thread(app, chatKey)
        ChatNotifications.cancel(app, chatKey)
        // Not worth bringing the notification back for: the chat simply stays unread.
        if (thread != null) call(app, thread, "read", null) {}
      }

      ACTION_MUTE -> {
        val thread = ChatNotifications.thread(app, chatKey) ?: return
        ChatNotifications.cancel(app, chatKey)
        call(app, thread, "mute", null) { done ->
          if (!done) ChatNotifications.restore(app, thread, "Not muted. Try again")
        }
      }
    }
  }

  // Off the main thread, holding the broadcast open until the answer is in.
  private fun call(context: Context, thread: ChatThread, action: String, text: String?, after: (Boolean) -> Unit) {
    val pending = goAsync()
    Thread {
      try {
        after(ChatApi.press(context, thread.actionToken, action, text))
      } catch (_: Exception) {
        // Shown as not done where that matters (after); never a crash.
      } finally {
        pending.finish()
      }
    }.start()
  }

  companion object {
    const val ACTION_REPLY = "expo.modules.splixalarm.CHAT_REPLY"
    const val ACTION_READ = "expo.modules.splixalarm.CHAT_READ"
    const val ACTION_MUTE = "expo.modules.splixalarm.CHAT_MUTE"
    const val ACTION_DISMISSED = "expo.modules.splixalarm.CHAT_DISMISSED"
    const val KEY_TEXT = "splixChatReply"
    private const val EXTRA_CHAT = "splixChatKey"
    private const val MAX_REPLY = 2000

    fun intent(context: Context, action: String, chatKey: String): Intent =
      Intent(context, ChatActionReceiver::class.java).setAction(action).putExtra(EXTRA_CHAT, chatKey)
  }
}

/** POST /notifications/chat-action on the app's server (backend notification.routes). */
internal object ChatApi {
  private const val CONNECT_MS = 4_000
  private const val READ_MS = 5_000

  fun press(context: Context, key: String, action: String, text: String?): Boolean {
    val base = ChatNotifications.api(context) ?: return false
    val connection = URL("$base/notifications/chat-action").openConnection() as HttpURLConnection
    return try {
      connection.requestMethod = "POST"
      connection.connectTimeout = CONNECT_MS
      connection.readTimeout = READ_MS
      connection.doOutput = true
      connection.setRequestProperty("Content-Type", "application/json")
      connection.setRequestProperty("Accept", "application/json")
      connection.setRequestProperty("Authorization", "Bearer $key")
      val body = JSONObject().put("action", action)
      if (text != null) body.put("text", text)
      connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
      connection.responseCode in 200..299
    } finally {
      connection.disconnect()
    }
  }
}
