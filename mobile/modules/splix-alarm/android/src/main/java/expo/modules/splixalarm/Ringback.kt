package expo.modules.splixalarm

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import kotlin.math.PI
import kotlin.math.sin

/**
 * The "ring ring" the caller hears while the group is being rung, so they know
 * the call is going through (Dec 2026). Two short rings and a pause, as on a
 * phone in India: 400 Hz and 450 Hz together, 0.4 s on, 0.2 s off, 0.4 s on,
 * 2 s off, over and over until it is stopped.
 *
 * Made here rather than read from a file, and played as an in-call signal
 * (USAGE_VOICE_COMMUNICATION_SIGNALLING, the kind of sound a busy tone is):
 * it comes out where the call's own sound does, earpiece or loudspeaker, at
 * the call's volume, and it takes no audio focus, so the call's sound and the
 * speaker choice are left exactly as they are.
 */
object Ringback {
  private const val RATE = 16000
  private const val EDGE_SECONDS = 0.01
  private val PATTERN = listOf(0.4 to true, 0.2 to false, 0.4 to true, 2.0 to false)

  private var track: AudioTrack? = null

  // One whole cycle of the pattern, as 16-bit samples.
  private fun cycle(): ShortArray {
    val total = PATTERN.sumOf { (seconds, _) -> (seconds * RATE).toInt() }
    val out = ShortArray(total)
    var at = 0
    for ((seconds, on) in PATTERN) {
      val count = (seconds * RATE).toInt()
      for (k in 0 until count) {
        if (on) {
          val t = k.toDouble() / RATE
          // A soft start and end to each ring, so it does not click.
          val edge = minOf(1.0, k / (EDGE_SECONDS * RATE), (count - k) / (EDGE_SECONDS * RATE))
          val wave = (sin(2 * PI * 400 * t) + sin(2 * PI * 450 * t)) / 2
          out[at] = (wave * edge * 0.5 * Short.MAX_VALUE).toInt().toShort()
        }
        at++
      }
    }
    return out
  }

  @Synchronized
  fun start() {
    if (track != null) return
    val samples = cycle()
    val made = AudioTrack.Builder()
      .setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION_SIGNALLING)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
          .build()
      )
      .setAudioFormat(
        AudioFormat.Builder()
          .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
          .setSampleRate(RATE)
          .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
          .build()
      )
      .setTransferMode(AudioTrack.MODE_STATIC)
      .setBufferSizeInBytes(samples.size * 2)
      .build()
    try {
      made.write(samples, 0, samples.size)
      made.setLoopPoints(0, samples.size, -1)
      made.play()
      track = made
    } catch (e: Exception) {
      made.release()
      throw e
    }
  }

  @Synchronized
  fun stop() {
    val playing = track ?: return
    track = null
    try {
      playing.stop()
    } catch (_: Exception) {
      // Never started properly: nothing to stop.
    }
    playing.release()
  }
}
