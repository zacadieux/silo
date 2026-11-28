package app.silo.tv

import android.content.Context
import android.hardware.display.DisplayManager
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.os.Build
import android.provider.Settings
import android.view.Display

/** What this TV box can play without the server converting it, sent to /playback as query parameters. */
object DeviceInfo {
    var name: String = "Android TV"
        private set
    var caps: String = "containers=mp4,mkv,mov,webm&video=h264&audioCodecs=aac,mp3&maxHeight=1080"
        private set
    var directAudio: Set<String> = setOf("aac", "mp3")
        private set

    fun init(context: Context) {
        name = deviceName(context)
        try { caps = computeCaps(context) } catch (_: Exception) { }
    }

    private fun deviceName(context: Context): String {
        val n = try { Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME) } catch (_: Exception) { null }
        val base = n?.takeIf { it.isNotBlank() } ?: "${Build.MANUFACTURER} ${Build.MODEL}".trim()
        val label = if (base.contains("tv", true)) base else "$base (Android TV)"
        return label.take(60)
    }

    private fun decoders(): Array<MediaCodecInfo> =
        MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.filter { !it.isEncoder }.toTypedArray()

    private fun computeCaps(context: Context): String {
        val list = decoders()
        fun has(mime: String) = list.any { c -> c.supportedTypes.any { it.equals(mime, true) } }
        fun hasProfile(mime: String, profile: Int) = list.any { c ->
            c.supportedTypes.any { it.equals(mime, true) } &&
                try { c.getCapabilitiesForType(mime).profileLevels.any { it.profile == profile } } catch (_: Exception) { false }
        }
        val video = mutableListOf("h264")
        if (has("video/hevc")) {
            video += "hevc"
            if (hasProfile("video/hevc", MediaCodecInfo.CodecProfileLevel.HEVCProfileMain10)) video += "hevc-10bit"
        }
        if (has("video/x-vnd.on2.vp9")) {
            video += "vp9"
            if (hasProfile("video/x-vnd.on2.vp9", MediaCodecInfo.CodecProfileLevel.VP9Profile2)) video += "vp9-10bit"
        }
        if (has("video/av01")) {
            video += "av1"
            video += "av1-10bit"
        }
        if (has("video/mpeg2")) video += "mpeg2video"
        if (has("video/mp4v-es")) video += "mpeg4"
        // ExoPlayer ships its own decoders for none of these, so only list what the box can decode (or pass through).
        val audio = mutableListOf("aac", "mp3")
        if (has("audio/flac")) audio += "flac"
        if (has("audio/opus")) audio += "opus"
        if (has("audio/vorbis")) audio += "vorbis"
        if (has("audio/raw")) { audio += "pcm_s16le"; audio += "pcm_s24le" }
        if (has("audio/ac3") || passthrough(context, android.media.AudioFormat.ENCODING_AC3)) audio += "ac3"
        if (has("audio/eac3") || passthrough(context, android.media.AudioFormat.ENCODING_E_AC3)) audio += "eac3"
        if (passthrough(context, android.media.AudioFormat.ENCODING_DTS)) audio += "dts"
        directAudio = audio.toSet()
        return "containers=mp4,mkv,mov,webm&video=${video.joinToString(",")}&audioCodecs=${audio.joinToString(",")}&maxHeight=${maxHeight(context)}"
    }

    private fun passthrough(context: Context, encoding: Int): Boolean = try {
        @Suppress("DEPRECATION")
        val caps = androidx.media3.exoplayer.audio.AudioCapabilities.getCapabilities(context)
        caps.supportsEncoding(encoding)
    } catch (_: Exception) { false }

    private fun maxHeight(context: Context): Int {
        val dm = context.getSystemService(Context.DISPLAY_SERVICE) as DisplayManager
        val d = dm.getDisplay(Display.DEFAULT_DISPLAY) ?: return 1080
        val h = if (Build.VERSION.SDK_INT >= 23) d.supportedModes.maxOfOrNull { minOf(it.physicalWidth, it.physicalHeight) } ?: 1080 else 1080
        return when {
            h >= 2000 -> 2160
            h >= 1000 -> 1080
            else -> 720
        }
    }
}
