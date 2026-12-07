package expo.modules.splixalarm

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Reading a chat message out of a push, and stacking a chat's messages into
 * one notification. A push this side cannot read must come back null, so it
 * is shown the old way rather than lost.
 *
 *   gradlew :splix-alarm:testDebugUnitTest      (from mobile/android)
 */
class ChatTest {
  private val goa = "aaaaaaaaaaaaaaaaaaaaaaaa"
  private val asha = "bbbbbbbbbbbbbbbbbbbbbbbb"
  private val ben = "cccccccccccccccccccccccc"
  private val dm = "dddddddddddddddddddddddd"
  private var nextId = 0

  private fun id(): String {
    nextId += 1
    return "e".repeat(20) + nextId.toString().padStart(4, '0')
  }

  private fun groupJson(
    senderId: String = asha,
    senderName: String = "Asha",
    kind: String = "text",
    line: String = "Dinner at 8?",
    messageId: String = id(),
    extra: String = "",
  ) = """{"type":"chat","groupId":"$goa","groupName":"Goa trip","chatKey":"g:$goa","messageId":"$messageId",""" +
    """"senderId":"$senderId","senderName":"$senderName","kind":"$kind","line":"$line",""" +
    """"sentAt":"2026-12-07T10:00:00.000Z","actionToken":"key-for-ben"$extra}"""

  private fun push(json: String) = ChatPush.fromPush(mapOf("title" to "Goa trip", "message" to "Asha: hi", "body" to json))!!

  @Test
  fun readsAGroupMessage() {
    val read = push(groupJson())
    assertEquals("g:$goa", read.chatKey)
    assertTrue(read.isGroup)
    assertEquals("Goa trip", read.title)
    assertEquals("Asha", read.senderName)
    assertEquals("Dinner at 8?", read.line)
    assertEquals(1_796_637_600_000L, read.at)
    assertEquals("key-for-ben", read.actionToken)
  }

  @Test
  fun readsADirectMessage() {
    val json = """{"type":"dm","conversationId":"$dm","chatKey":"d:$dm","messageId":"${id()}","senderId":"$asha",""" +
      """"senderName":"Asha","kind":"text","line":"On my way","sentAt":"2026-12-07T10:00:00.000Z","actionToken":"k"}"""
    val read = push(json)
    assertEquals("d:$dm", read.chatKey)
    assertEquals(false, read.isGroup)
    assertEquals("Asha", read.title)
  }

  @Test
  fun leavesOtherPushesAlone() {
    // An older server: no chatKey or key. Shown the old way.
    assertNull(ChatPush.fromJsonText("""{"type":"chat","groupId":"$goa","groupName":"Goa trip","messageId":"${id()}"}"""))
    // Not a chat at all.
    assertNull(ChatPush.fromJsonText("""{"type":"expense","groupId":"$goa"}"""))
    assertNull(ChatPush.fromJsonText("""{"type":"call","action":"ring","groupId":"$goa"}"""))
    assertNull(ChatPush.fromJsonText("not json"))
    assertNull(ChatPush.fromJsonText(null))
    // A chat key that does not match the chat, or an id that is not a server id.
    assertNull(ChatPush.fromJsonText(groupJson().replace("\"chatKey\":\"g:$goa\"", "\"chatKey\":\"g:$dm\"")))
    assertNull(ChatPush.fromJsonText(groupJson().replace("\"groupId\":\"$goa\"", "\"groupId\":\"../etc\"")))
  }

  @Test
  fun stacksMessagesInOrder() {
    val first = push(groupJson(line = "Dinner at 8?"))
    val second = push(groupJson(senderId = ben, senderName = "Ben", line = "Works for me"))
    val thread = ChatThread.start(first).with(first)!!.with(second)!!
    assertEquals(listOf("Dinner at 8?", "Works for me"), thread.lines.map { it.text })
    assertEquals(listOf("Asha", "Ben"), thread.lines.map { it.senderName })
    assertEquals(2, thread.unread)
    assertEquals("Goa trip (2 messages)", thread.headline())
  }

  @Test
  fun foldsPhotosSentOneAfterAnother() {
    var thread: ChatThread? = null
    repeat(3) {
      val photo = push(groupJson(kind = "image", line = "📷 Photo"))
      thread = (thread ?: ChatThread.start(photo)).with(photo)
    }
    assertEquals(1, thread!!.lines.size)
    assertEquals("📷 3 photos", thread!!.lines[0].text)
    assertEquals(3, thread!!.unread)

    // A video next starts a new line; so does a photo from someone else.
    val video = push(groupJson(kind = "video", line = "🎥 Video"))
    val bens = push(groupJson(senderId = ben, senderName = "Ben", kind = "image", line = "📷 Photo"))
    val after = thread!!.with(video)!!.with(bens)!!
    assertEquals(listOf("📷 3 photos", "🎥 Video", "📷 Photo"), after.lines.map { it.text })
  }

  @Test
  fun aPushDeliveredTwiceShowsOnce() {
    val once = push(groupJson(messageId = "f".repeat(24)))
    val thread = ChatThread.start(once).with(once)!!
    assertNull(thread.with(once))
  }

  @Test
  fun keepsOnlyTheNewestLines() {
    var thread = ChatThread.start(push(groupJson()))
    repeat(12) { i -> thread = thread.with(push(groupJson(line = "message $i")))!! }
    assertEquals(ChatThread.MAX_LINES, thread.lines.size)
    assertEquals("message 11", thread.lines.last().text)
    assertEquals(12, thread.unread)
  }

  @Test
  fun aReplyShowsAsYoursAndReadsTheChat() {
    val first = push(groupJson())
    val thread = ChatThread.start(first).with(first)!!.withReply("Sounds good", 5L)
    assertEquals("Sounds good", thread.lines.last().text)
    assertTrue(thread.lines.last().mine)
    assertEquals(0, thread.unread)
    assertEquals("Goa trip", thread.headline())
    // A photo after your reply does not fold into it.
    val photo = push(groupJson(kind = "image", line = "📷 Photo"))
    assertEquals(3, thread.with(photo)!!.lines.size)
    // A reply that could not be sent comes back off.
    assertEquals(1, thread.withoutReply("Sounds good").lines.size)
  }

  @Test
  fun survivesBeingKept() {
    val first = push(groupJson())
    val thread = ChatThread.start(first).with(first)!!.withReply("ok", 9L)
    val back = ChatThread.fromJsonOrNull(thread.toJson().toString())
    assertEquals(thread, back)
    // A kept thread whose ids were tampered with is not trusted.
    assertNull(ChatThread.fromJsonOrNull(thread.toJson().put("targetId", "nope").toString()))
  }

  @Test
  fun aTapOpensOnlyRealChats() {
    val open = ChatOpen.fromJsonOrNull(ChatOpen(true, goa).toJson())
    assertNotNull(open)
    assertEquals(mapOf("type" to "chat", "groupId" to goa), open!!.toMap())
    assertEquals(mapOf("type" to "dm", "conversationId" to dm), ChatOpen.fromJsonOrNull(ChatOpen(false, dm).toJson())!!.toMap())
    assertNull(ChatOpen.fromJsonOrNull("""{"type":"chat","groupId":"../../admin"}"""))
    assertNull(ChatOpen.fromJsonOrNull("""{"type":"expense","groupId":"$goa"}"""))
  }
}
