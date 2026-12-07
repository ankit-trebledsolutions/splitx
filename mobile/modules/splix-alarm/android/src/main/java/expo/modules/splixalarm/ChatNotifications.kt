package expo.modules.splixalarm

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput

/**
 * Chat messages, stacked as WhatsApp does: one notification per group (or
 * direct chat) that grows with each message, sender by sender, with photos
 * sent one after another folded into "📷 3 photos". On it:
 *
 *   Reply         a text box; the reply is sent without opening the app and
 *                 shows under the messages as "You"
 *   Mark as read  the chat is marked read, and the notification goes
 *   Mute          (groups) no more notifications from this group
 *
 * The buttons work while the app is closed: ChatActionReceiver sends them to
 * the server with the key the push carried (ChatThread.actionToken), to the
 * address JavaScript left here (setApi). What each chat shows is kept in this
 * app's private storage until the notification goes.
 */
@SuppressLint("MissingPermission") // Posting without the permission is simply dropped by Android.
object ChatNotifications {
  // Where a tap leads, as JSON (ChatOpen), on the intent that opens the app.
  const val EXTRA_OPEN = "splixChatOpen"

  // Every chat's notification has this id; the chat key is its tag.
  private const val NOTIFICATION_ID = 7321

  // Bump the suffix to change the channel's sound or importance: Android keeps
  // a channel's settings for good once it exists.
  private const val CHANNEL = "splix_chat_messages_v1"

  private const val ACCENT = 0xFF00C4D0.toInt()
  private const val PREFS = "splix_chat_notifications"
  private const val KEY_API = "apiBase"
  private const val THREAD = "thread:"

  val lock = Any()

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  // ---- What JavaScript tells this side ---------------------------------------

  /** The API's address (".../api/v1"), for the buttons. */
  fun setApi(context: Context, url: String) {
    val clean = url.trim().trimEnd('/')
    if (!clean.startsWith("https://") && !clean.startsWith("http://")) return
    prefs(context).edit().putString(KEY_API, clean).apply()
  }

  fun api(context: Context): String? = prefs(context).getString(KEY_API, null)

  // ---- The kept threads -------------------------------------------------------

  fun thread(context: Context, chatKey: String): ChatThread? =
    ChatThread.fromJsonOrNull(prefs(context).getString(THREAD + chatKey, null))

  private fun save(context: Context, thread: ChatThread) {
    prefs(context).edit().putString(THREAD + thread.chatKey, thread.toJson().toString()).apply()
  }

  private fun forget(context: Context, chatKey: String) {
    prefs(context).edit().remove(THREAD + chatKey).apply()
  }

  // ---- Showing ----------------------------------------------------------------

  /** A message arrived: add it to its chat's notification. False if nothing was shown. */
  fun show(context: Context, push: ChatPush): Boolean = synchronized(lock) {
    val kept = thread(context, push.chatKey) ?: ChatThread.start(push)
    val next = kept.with(push) ?: return@synchronized true // already on screen
    save(context, next)
    post(context, next, alert = true)
    true
  }

  /** A reply was typed: show it under the messages straight away. */
  fun showReply(context: Context, chatKey: String, text: String): ChatThread? = synchronized(lock) {
    val kept = thread(context, chatKey) ?: return@synchronized null
    val next = kept.withReply(text, System.currentTimeMillis())
    save(context, next)
    post(context, next, alert = false)
    kept
  }

  /** The reply did not reach the server: take it back off and say so. */
  fun replyFailed(context: Context, chatKey: String, text: String) = synchronized(lock) {
    val kept = thread(context, chatKey) ?: return@synchronized
    val next = kept.withoutReply(text)
    save(context, next)
    post(context, next, alert = false, note = "Reply not sent")
  }

  /** Put a thread back up after a button that took it down did not work (Mute). */
  fun restore(context: Context, thread: ChatThread, note: String) = synchronized(lock) {
    save(context, thread)
    post(context, thread, alert = false, note = note)
  }

  /** Redraw a chat's notification as it is (after an empty reply, which Android leaves spinning). */
  fun redraw(context: Context, chatKey: String) = synchronized(lock) {
    val kept = thread(context, chatKey)
    if (kept == null) cancelShown(context, chatKey) else post(context, kept, alert = false)
  }

  /** The chat was opened, read, muted or swiped away: its notification and history go. */
  fun cancel(context: Context, chatKey: String) = synchronized(lock) {
    forget(context, chatKey)
    cancelShown(context, chatKey)
  }

  /** Signing out: nothing of the last person's chats may stay, on screen or kept. */
  fun cancelEverything(context: Context) = synchronized(lock) {
    val api = api(context)
    prefs(context).edit().clear().apply()
    if (api != null) prefs(context).edit().putString(KEY_API, api).apply()
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    try {
      for (shown in manager.activeNotifications) {
        if (shown.id == NOTIFICATION_ID) manager.cancel(shown.tag, shown.id)
      }
    } catch (_: Exception) {
      // Nothing to clear, or the list could not be read: not worth failing a sign-out over.
    }
  }

  private fun cancelShown(context: Context, chatKey: String) {
    NotificationManagerCompat.from(context).cancel(chatKey, NOTIFICATION_ID)
  }

  private fun ensureChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (manager.getNotificationChannel(CHANNEL) != null) return
    val channel = NotificationChannel(CHANNEL, "Chat messages", NotificationManager.IMPORTANCE_HIGH).apply {
      description = "Messages in your groups and direct chats"
      enableVibration(true)
    }
    manager.createNotificationChannel(channel)
  }

  private fun post(context: Context, thread: ChatThread, alert: Boolean, note: String? = null) {
    ensureChannel(context)
    val me = Person.Builder().setName("You").setKey("me").build()
    val style = NotificationCompat.MessagingStyle(me).setGroupConversation(thread.isGroup)
    // A direct chat is headed by the person's name, which each message already carries.
    if (thread.isGroup) style.conversationTitle = thread.headline()
    for (line in thread.lines) {
      // No person: a message of the phone's owner (a reply sent from here).
      val person = if (line.mine) null else Person.Builder().setName(line.senderName).setKey(line.senderId.ifEmpty { line.senderName }).build()
      style.addMessage(NotificationCompat.MessagingStyle.Message(line.text, line.at, person))
    }

    val builder = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(R.drawable.splix_ic_chat)
      .setColor(ACCENT)
      .setStyle(style)
      .setContentTitle(if (thread.isGroup) thread.headline() else thread.title)
      .setContentText(thread.lines.lastOrNull()?.let { if (it.mine) "You: ${it.text}" else it.text } ?: "")
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setWhen(thread.lastAt())
      .setShowWhen(true)
      .setNumber(thread.unread)
      .setAutoCancel(true)
      // A new message sounds; redrawing for a reply or a failed button does not.
      .setOnlyAlertOnce(!alert)
      .setContentIntent(openApp(context, thread))
      .setDeleteIntent(broadcast(context, ChatActionReceiver.ACTION_DISMISSED, thread.chatKey))
      .addAction(replyAction(context, thread.chatKey))
      .addAction(
        NotificationCompat.Action.Builder(0, "Mark as read", broadcast(context, ChatActionReceiver.ACTION_READ, thread.chatKey))
          .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
          .setShowsUserInterface(false)
          .build()
      )
    if (thread.isGroup) {
      builder.addAction(
        NotificationCompat.Action.Builder(0, "Mute", broadcast(context, ChatActionReceiver.ACTION_MUTE, thread.chatKey))
          .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MUTE)
          .setShowsUserInterface(false)
          .build()
      )
    }
    if (note != null) builder.setSubText(note)
    if (alert && Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      // Before Android 8 there are no channels: the sound belongs to the notification.
      builder.setDefaults(NotificationCompat.DEFAULT_SOUND or NotificationCompat.DEFAULT_VIBRATE)
    }
    NotificationManagerCompat.from(context).notify(thread.chatKey, NOTIFICATION_ID, builder.build())
  }

  private fun replyAction(context: Context, chatKey: String): NotificationCompat.Action {
    val input = RemoteInput.Builder(ChatActionReceiver.KEY_TEXT).setLabel("Message").build()
    // The typed text is added to this intent by Android, so it must be mutable.
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or
      (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0)
    val intent = PendingIntent.getBroadcast(
      context,
      requestCode(chatKey, ChatActionReceiver.ACTION_REPLY),
      ChatActionReceiver.intent(context, ChatActionReceiver.ACTION_REPLY, chatKey),
      flags
    )
    return NotificationCompat.Action.Builder(0, "Reply", intent)
      .addRemoteInput(input)
      .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
      .setShowsUserInterface(false)
      .setAllowGeneratedReplies(true)
      .build()
  }

  private fun broadcast(context: Context, action: String, chatKey: String): PendingIntent =
    PendingIntent.getBroadcast(
      context,
      requestCode(chatKey, action),
      ChatActionReceiver.intent(context, action, chatKey),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

  // Opens the app at the chat (JavaScript reads the extra).
  private fun openApp(context: Context, thread: ChatThread): PendingIntent? {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    launch.putExtra(EXTRA_OPEN, ChatOpen(thread.isGroup, thread.targetId).toJson())
    return PendingIntent.getActivity(
      context,
      requestCode(thread.chatKey, "open"),
      launch,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  // One pending intent per chat and button, or each would overwrite the last one's extra.
  private fun requestCode(chatKey: String, what: String) = "chat:$chatKey:$what".hashCode()
}
