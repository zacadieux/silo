package com.cadicarp.silo.tv.data

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Seek-bar thumbnails in Roku's BIF format, as the server's /trickplay.bif sends them:
 * a 64-byte header, an index of (frame, offset) pairs, then one JPEG per interval.
 */
class Bif(private val data: ByteArray) {
    val intervalMs: Long
    private val offsets: IntArray

    init {
        val b = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN)
        require(data.size > 64 && data[1] == 'B'.code.toByte() && data[2] == 'I'.code.toByte() && data[3] == 'F'.code.toByte()) { "Not a BIF file" }
        val count = b.getInt(12)
        intervalMs = b.getInt(16).toLong().takeIf { it > 0 } ?: 1000L
        offsets = IntArray(count + 1) { i -> b.getInt(64 + i * 8 + 4) }
    }

    val count get() = offsets.size - 1

    /** The thumbnail for a position in the video, or null if there is none. */
    fun frameAt(positionMs: Long): Bitmap? {
        if (count <= 0) return null
        val i = (positionMs / intervalMs).toInt().coerceIn(0, count - 1)
        val start = offsets[i]
        val end = offsets[i + 1]
        if (start < 0 || end > data.size || end <= start) return null
        return BitmapFactory.decodeByteArray(data, start, end - start)
    }
}
