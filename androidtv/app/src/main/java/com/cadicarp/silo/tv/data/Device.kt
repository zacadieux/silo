package com.cadicarp.silo.tv.data

import android.content.Context
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.os.Build
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.common.util.Util
import androidx.media3.exoplayer.audio.AudioCapabilities

object Device {
    /** Shown on the server's device list ("Google TV - Chromecast"). */
    val name: String
        get() = "Google TV - " + (Build.MODEL?.takeIf { it.isNotBlank() } ?: "Android TV")

    /**
     * What this TV can play without the server converting it, in the query format the Roku app sends:
     * containers=mp4,mkv&video=h264,hevc&audioCodecs=aac,ac3&maxHeight=2160
     */
    @OptIn(UnstableApi::class)
    @Suppress("DEPRECATION")
    fun caps(context: Context): String {
        val decoders = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.filter { !it.isEncoder }
        fun has(mime: String) = decoders.any { ci -> ci.supportedTypes.any { it.equals(mime, ignoreCase = true) } }
        fun hevc10() = decoders.any { ci ->
            ci.supportedTypes.any { it.equals("video/hevc", true) } && runCatching {
                ci.getCapabilitiesForType("video/hevc").profileLevels.any { it.profile == MediaCodecInfo.CodecProfileLevel.HEVCProfileMain10 }
            }.getOrDefault(false)
        }

        val video = mutableListOf("h264")
        if (has("video/hevc")) {
            video += "hevc"
            if (hevc10()) video += "hevc-10bit"
        }
        if (has("video/x-vnd.on2.vp9")) video += "vp9"
        if (has("video/av01")) video += "av1"
        if (has("video/mpeg2")) video += "mpeg2video"

        val audio = mutableListOf("aac", "mp3")
        if (has("audio/opus")) audio += "opus"
        if (has("audio/vorbis")) audio += "vorbis"
        if (has("audio/flac")) audio += "flac"
        if (has("audio/alac")) audio += "alac"
        val passthrough = runCatching { AudioCapabilities.getCapabilities(context) }.getOrNull()
        fun pass(enc: Int) = passthrough?.supportsEncoding(enc) == true
        if (has("audio/ac3") || pass(C.ENCODING_AC3)) audio += "ac3"
        if (has("audio/eac3") || pass(C.ENCODING_E_AC3)) audio += "eac3"
        if (pass(C.ENCODING_DTS)) audio += "dts"
        if (pass(C.ENCODING_DOLBY_TRUEHD)) audio += "truehd"
        audio += "pcm_s16le"

        val size = runCatching { Util.getCurrentDisplayModeSize(context) }.getOrNull()
        val h = size?.let { maxOf(it.x * 9 / 16, it.y) } ?: 1080
        val maxHeight = when {
            h >= 2000 -> 2160
            h >= 1000 -> 1080
            else -> 720
        }
        return "containers=mp4,mkv,webm,mov,mp3,flac,ogg,oga,opus,wav,aac&video=${video.joinToString(",")}&audioCodecs=${audio.joinToString(",")}&maxHeight=$maxHeight"
    }
}

/** Picks the audio and subtitle tracks from the profile's language settings, the same way the web and Roku players do. */
object Tracks {
    /** Same list and codes as the web app: [code, name, other spellings…]. */
    val LANGUAGES: List<List<String>> = listOf(
        listOf("eng", "English", "en"), listOf("spa", "Spanish", "es"), listOf("fre", "French", "fr", "fra"), listOf("ger", "German", "de", "deu"),
        listOf("ita", "Italian", "it"), listOf("por", "Portuguese", "pt"), listOf("dut", "Dutch", "nl", "nld"), listOf("swe", "Swedish", "sv"),
        listOf("nor", "Norwegian", "no", "nob", "nno"), listOf("dan", "Danish", "da"), listOf("fin", "Finnish", "fi"), listOf("pol", "Polish", "pl"),
        listOf("cze", "Czech", "cs", "ces"), listOf("hun", "Hungarian", "hu"), listOf("gre", "Greek", "el", "ell"), listOf("tur", "Turkish", "tr"),
        listOf("rus", "Russian", "ru"), listOf("ukr", "Ukrainian", "uk"), listOf("ara", "Arabic", "ar"), listOf("heb", "Hebrew", "he"),
        listOf("hin", "Hindi", "hi"), listOf("jpn", "Japanese", "ja"), listOf("kor", "Korean", "ko"), listOf("chi", "Chinese", "zh", "zho"),
        listOf("tha", "Thai", "th"), listOf("vie", "Vietnamese", "vi"),
    )
    private val KEY: Map<String, String> = buildMap { for (l in LANGUAGES) { put(l[0], l[0]); l.drop(2).forEach { put(it, l[0]) } } }
    fun langKey(c: String?): String = c?.lowercase()?.let { KEY[it] ?: it } ?: ""
    fun langName(c: String?): String = LANGUAGES.firstOrNull { it[0] == langKey(c) }?.get(1) ?: (c ?: "")

    fun sameLang(a: String?, b: String?): Boolean = !a.isNullOrEmpty() && !b.isNullOrEmpty() && langKey(a) == langKey(b)

    data class Pick(val audio: Int, val sub: Subtitle?)

    fun pick(item: Item, prefs: Prefs?): Pick {
        val audios = item.audioTracks
        val subs = item.subtitles
        var audio = 0
        val audioPref = prefs?.audioLanguage
        if (!audioPref.isNullOrEmpty()) {
            audios.indexOfFirst { sameLang(it.language, audioPref) }.takeIf { it >= 0 }?.let { audio = it }
        } else {
            audios.indexOfFirst { it.default }.takeIf { it >= 0 }?.let { audio = it }
        }
        val mode = prefs?.subtitleMode?.takeIf { it.isNotEmpty() } ?: "auto"
        val subLang = prefs?.subtitleLanguage?.takeIf { it.isNotEmpty() } ?: audioPref?.takeIf { it.isNotEmpty() } ?: prefs?.homeLanguage
        val audioLang = audios.getOrNull(audio)?.language
        // Text subtitles first; picture subtitles ("burn") need the video re-encoded.
        val inLang = listOf(false, true).flatMap { burn ->
            subs.filter { (it.kind == "burn") == burn && (subLang.isNullOrEmpty() || sameLang(it.language, subLang)) }
        }
        var forced = inLang.firstOrNull { it.forced }
        if (forced == null && subLang.isNullOrEmpty()) forced = subs.firstOrNull { it.forced }
        val full = inLang.firstOrNull { !it.forced } ?: forced
        val sub = when (mode) {
            "always" -> full
            "auto" -> if (audioLang != null && !subLang.isNullOrEmpty() && !sameLang(audioLang, subLang)) full else forced
            "forced" -> forced
            else -> null
        }
        return Pick(audio, sub)
    }
}
