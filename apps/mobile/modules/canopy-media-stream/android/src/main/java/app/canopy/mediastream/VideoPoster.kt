package app.canopy.mediastream

import android.graphics.Bitmap
import android.media.MediaDataSource
import android.media.MediaMetadataRetriever
import android.os.Build
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

private const val EDGE = 640

internal fun videoPoster(url: String, timeMs: Int): ByteArray {
  val reader = MediaMetadataRetriever()
  try {
    reader.setDataSource(FrameSource(URL(url)))
    val timeUs = timeMs * 1000L
    val frame = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      reader.getScaledFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST, EDGE, EDGE)
        ?: reader.getScaledFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, EDGE, EDGE)
    } else {
      reader.smallFrame(timeUs)
    } ?: throw IllegalStateException("Frame unavailable")
    try {
      val bytes = ByteArrayOutputStream()
      check(frame.compress(Bitmap.CompressFormat.JPEG, 82, bytes))
      return bytes.toByteArray()
    } finally {
      frame.recycle()
    }
  } finally {
    reader.release()
  }
}

// Giving the retriever an HTTP URL makes Android buffer the entire stream even for one frame.
// Read only the blocks the decoder asks for through the existing private loopback listener.
private class FrameSource(private val url: URL) : MediaDataSource() {
  private val block = ByteArray(128 * 1024)
  private var start = -1L
  private val length = request("HEAD") { it.contentLengthLong }

  override fun getSize() = length
  override fun close() {}

  override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
    if (size == 0) return 0
    if (position !in 0 until length) return -1
    val page = position - position % block.size
    if (page != start) {
      val count = minOf(length - page, block.size.toLong()).toInt()
      start = -1
      try {
        request("GET", "bytes=$page-${page + count - 1}") {
          DataInputStream(it.inputStream).use { input -> input.readFully(block, 0, count) }
        }
      } catch (_: IOException) {
        // End of the preview budget. Let the codec flush frames already queued for decoding.
        return -1
      }
      start = page
    }
    val from = (position - page).toInt()
    val count = minOf(size, block.size - from, (length - position).toInt())
    block.copyInto(buffer, offset, from, from + count)
    return count
  }

  private fun <T> request(method: String, range: String? = null, read: (HttpURLConnection) -> T): T {
    val connection = url.openConnection() as HttpURLConnection
    try {
      connection.requestMethod = method
      connection.instanceFollowRedirects = false
      connection.useCaches = false
      connection.connectTimeout = 2000
      connection.readTimeout = 8000
      if (range != null) connection.setRequestProperty("Range", range)
      val expected = if (range == null) 200 else 206
      if (connection.responseCode != expected) throw IOException("Frame unavailable")
      return read(connection)
    } finally {
      connection.disconnect()
    }
  }
}

// Before API 27 the retriever can only decode the original size.
private fun MediaMetadataRetriever.smallFrame(timeUs: Long): Bitmap? {
  val width = extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toLongOrNull() ?: return null
  val height = extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toLongOrNull() ?: return null
  if (width * height !in 1..8_294_400L) return null
  val frame = getFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST) ?: return null
  val longest = maxOf(frame.width, frame.height)
  if (longest <= EDGE) return frame
  return try {
    Bitmap.createScaledBitmap(frame, maxOf(1, frame.width * EDGE / longest), maxOf(1, frame.height * EDGE / longest), true)
  } finally {
    frame.recycle()
  }
}
