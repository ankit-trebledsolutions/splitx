package expo.modules.splixalarm

import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

/**
 * One chat message, as the server's push brings it (notifyChat in
 * backend/src/services/message.service.js, sendMessage in direct.service.js):
 * the server's `data`, as JSON text, under "body".
 *
 *   { type: 'chat', groupId, groupName, chatKey: 'g:<groupId>', ... }
 *   { type: 'dm', conversationId, chatKey: 'd:<conversationId>', ... }
 *
 * plus messageId, senderId, senderName, kind (text | image | video | audio |
 * file), line (what to show) and sentAt, and actionToken: the key that lets
 * this phone's Reply, Mark as read and Mute work for this one chat.
 *
 * A push from an older server has no chatKey or actionToken: fromPush answers
 * null and the push is shown the old way, by expo-notifications.
 */
data class ChatPush(
  val chatKey: String,
  val isGroup: Boolean,
  val targetId: String,
  val title: String,
  val messageId: String,
  val senderId: String,
  val senderName: String,
  val kind: String,
  val line: String,
  val at: Long,
  val actionToken: String,
) {
  companion object {
    private val KINDS = setOf("text", "image", "video", "audio", "file")
    private const val MAX_TEXT = 400
    private const val MAX_TOKEN = 2000

    fun fromPush(data: Map<String, String>, now: Long = System.currentTimeMillis()): ChatPush? =
      fromJsonText(data["body"], now)

    fun fromJsonText(body: String?, now: Long = System.currentTimeMillis()): ChatPush? {
      if (body.isNullOrEmpty()) return null
      val json = try {
        JSONObject(body)
      } catch (_: Exception) {
        return null
      }
      val type = json.optString("type")
      val isGroup = when (type) {
        "chat" -> true
        "dm" -> false
        else -> return null
      }
      val targetId = text(json, if (isGroup) "groupId" else "conversationId") ?: return null
      if (!ServerId.isValid(targetId)) return null
      val chatKey = text(json, "chatKey") ?: return null
      if (chatKey != keyOf(isGroup, targetId)) return null
      val token = text(json, "actionToken") ?: return null
      if (token.length > MAX_TOKEN) return null

      val senderName = (text(json, "senderName") ?: "Someone").take(80)
      val title = if (isGroup) (text(json, "groupName") ?: "Group chat").take(80) else senderName
      val kind = text(json, "kind")?.takeIf { it in KINDS } ?: "text"
      return ChatPush(
        chatKey = chatKey,
        isGroup = isGroup,
        targetId = targetId,
        title = title,
        messageId = text(json, "messageId")?.takeIf { ServerId.isValid(it) } ?: "",
        senderId = text(json, "senderId")?.takeIf { ServerId.isValid(it) } ?: "",
        senderName = senderName,
        kind = kind,
        line = (text(json, "line") ?: "New message").take(MAX_TEXT),
        at = parseTime(text(json, "sentAt")) ?: now,
        actionToken = token,
      )
    }

    fun keyOf(isGroup: Boolean, targetId: String) = if (isGroup) "g:$targetId" else "d:$targetId"

    // A field as non-blank text, or null.
    private fun text(json: JSONObject, name: String): String? =
      if (json.isNull(name)) null else json.optString(name).trim().takeIf { it.isNotEmpty() }

    // The server's ISO time ("2026-12-07T10:00:00.000Z"), in epoch milliseconds.
    fun parseTime(value: String?): Long? {
      if (value.isNullOrEmpty()) return null
      for (pattern in listOf("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", "yyyy-MM-dd'T'HH:mm:ss'Z'")) {
        try {
          val format = SimpleDateFormat(pattern, Locale.US)
          format.timeZone = TimeZone.getTimeZone("UTC")
          format.isLenient = false
          return format.parse(value)?.time
        } catch (_: Exception) {
          // Try the next shape.
        }
      }
      return null
    }
  }
}

/**
 * One line of a chat's notification: a message, or several photos (or videos)
 * one person sent one after another, folded into one line, "📷 3 photos".
 * `mine` marks a reply sent from the notification itself.
 */
data class ChatLine(
  val senderId: String,
  val senderName: String,
  val kind: String,
  val text: String,
  val count: Int,
  val at: Long,
  val mine: Boolean = false,
) {
  fun toJson(): JSONObject = JSONObject()
    .put("senderId", senderId)
    .put("senderName", senderName)
    .put("kind", kind)
    .put("text", text)
    .put("count", count)
    .put("at", at)
    .put("mine", mine)

  companion object {
    fun fromJson(json: JSONObject) = ChatLine(
      senderId = json.optString("senderId"),
      senderName = json.optString("senderName", "Someone"),
      kind = json.optString("kind", "text"),
      text = json.optString("text"),
      count = json.optInt("count", 1).coerceAtLeast(1),
      at = json.optLong("at", 0L),
      mine = json.optBoolean("mine", false),
    )
  }
}

/**
 * Everything one chat's notification shows: kept on the phone between pushes,
 * so each new message adds to the same notification instead of a new one.
 * Forgotten when the notification goes (tapped, swiped away, read, muted) or
 * the chat is opened in the app.
 *
 * unread: messages that arrived since the last reply from here.
 * seen: the newest message ids, so a push delivered twice shows once.
 */
data class ChatThread(
  val chatKey: String,
  val isGroup: Boolean,
  val targetId: String,
  val title: String,
  val actionToken: String,
  val lines: List<ChatLine>,
  val unread: Int,
  val seen: List<String>,
) {
  /** This thread with the message added, or null when it is already in it. */
  fun with(push: ChatPush): ChatThread? {
    if (push.messageId.isNotEmpty() && push.messageId in seen) return null
    val last = lines.lastOrNull()
    val folds = (push.kind == "image" || push.kind == "video") &&
      last != null && !last.mine && last.kind == push.kind &&
      last.senderId == push.senderId && push.senderId.isNotEmpty()
    val nextLines = if (folds && last != null) {
      val count = last.count + 1
      lines.dropLast(1) + last.copy(text = folded(push.kind, count), count = count, at = push.at)
    } else {
      lines + ChatLine(push.senderId, push.senderName, push.kind, push.line, 1, push.at)
    }
    return copy(
      // The group may have been renamed, and the newest key lives longest.
      title = push.title,
      actionToken = push.actionToken,
      lines = nextLines.takeLast(MAX_LINES),
      unread = unread + 1,
      seen = (if (push.messageId.isEmpty()) seen else seen + push.messageId).takeLast(MAX_SEEN),
    )
  }

  /** A reply sent from the notification: shown under the messages, and the chat counts as read. */
  fun withReply(text: String, at: Long): ChatThread = copy(
    lines = (lines + ChatLine("", "You", "text", text, 1, at, mine = true)).takeLast(MAX_LINES),
    unread = 0,
  )

  /** The same thread without a reply that could not be sent. */
  fun withoutReply(text: String): ChatThread {
    val index = lines.indexOfLast { it.mine && it.text == text }
    return if (index < 0) this else copy(lines = lines.filterIndexed { i, _ -> i != index })
  }

  /** What heads the notification: "Goa trip (3 messages)", as WhatsApp does. */
  fun headline(): String = if (unread > 1) "$title ($unread messages)" else title

  fun lastAt(): Long = lines.lastOrNull()?.at ?: 0L

  fun toJson(): JSONObject = JSONObject()
    .put("chatKey", chatKey)
    .put("isGroup", isGroup)
    .put("targetId", targetId)
    .put("title", title)
    .put("actionToken", actionToken)
    .put("lines", JSONArray().apply { lines.forEach { put(it.toJson()) } })
    .put("unread", unread)
    .put("seen", JSONArray().apply { seen.forEach { put(it) } })

  companion object {
    const val MAX_LINES = 8
    private const val MAX_SEEN = 40

    fun start(push: ChatPush) = ChatThread(
      chatKey = push.chatKey,
      isGroup = push.isGroup,
      targetId = push.targetId,
      title = push.title,
      actionToken = push.actionToken,
      lines = emptyList(),
      unread = 0,
      seen = emptyList(),
    )

    fun folded(kind: String, count: Int) =
      if (kind == "video") "🎥 $count videos" else "📷 $count photos"

    /** What the phone kept, or null if it is not a thread this version can trust. */
    fun fromJsonOrNull(text: String?): ChatThread? = try {
      if (text.isNullOrEmpty()) {
        null
      } else {
        val json = JSONObject(text)
        val isGroup = json.optBoolean("isGroup", true)
        val targetId = json.optString("targetId")
        val chatKey = json.optString("chatKey")
        val token = json.optString("actionToken")
        if (!ServerId.isValid(targetId) || chatKey != ChatPush.keyOf(isGroup, targetId) || token.isEmpty()) {
          null
        } else {
          val lines = json.optJSONArray("lines") ?: JSONArray()
          val seen = json.optJSONArray("seen") ?: JSONArray()
          ChatThread(
            chatKey = chatKey,
            isGroup = isGroup,
            targetId = targetId,
            title = json.optString("title", "Chat"),
            actionToken = token,
            lines = (0 until lines.length()).map { ChatLine.fromJson(lines.getJSONObject(it)) },
            unread = json.optInt("unread", 0),
            seen = (0 until seen.length()).map { seen.getString(it) },
          )
        }
      }
    } catch (_: Exception) {
      null
    }
  }
}

/**
 * Where a tap on a chat's notification asks the app to go. Any app can hand
 * the launch screen one of these, so ids are checked (ServerId) on the way in.
 */
data class ChatOpen(val isGroup: Boolean, val targetId: String) {
  fun toJson(): String = JSONObject()
    .put("type", if (isGroup) "chat" else "dm")
    .put(if (isGroup) "groupId" else "conversationId", targetId)
    .toString()

  fun toMap(): Map<String, Any?> =
    if (isGroup) mapOf("type" to "chat", "groupId" to targetId)
    else mapOf("type" to "dm", "conversationId" to targetId)

  companion object {
    fun fromJsonOrNull(text: String?): ChatOpen? = try {
      if (text.isNullOrEmpty()) {
        null
      } else {
        val json = JSONObject(text)
        when (json.optString("type")) {
          "chat" -> json.optString("groupId").takeIf { ServerId.isValid(it) }?.let { ChatOpen(true, it) }
          "dm" -> json.optString("conversationId").takeIf { ServerId.isValid(it) }?.let { ChatOpen(false, it) }
          else -> null
        }
      }
    } catch (_: Exception) {
      null
    }
  }
}
