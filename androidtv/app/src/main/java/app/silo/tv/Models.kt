package app.silo.tv

import org.json.JSONObject

class Me(o: JSONObject) {
    val id = o.optLong("id")
    val displayName = o.str("displayName") ?: o.str("username") ?: ""
    val isAdmin = o.optBoolean("isAdmin")
    val kid = o.optBoolean("kid")
    val profileCount = o.optInt("profileCount", 1)
    val avatar = o.str("avatar")
    val color = o.str("color")
    val audioLanguage = o.optJSONObject("prefs")?.str("audioLanguage") ?: ""
    val subtitleLanguage = o.optJSONObject("prefs")?.str("subtitleLanguage") ?: ""
    val subtitleMode = o.optJSONObject("prefs")?.str("subtitleMode") ?: "forced"
}

class Profile(o: JSONObject) {
    val id = o.optLong("id")
    val name = o.str("name") ?: ""
    val avatar = o.str("avatar")
    val color = o.str("color")
    val kid = o.optBoolean("kid")
    val hasPin = o.optBoolean("hasPin")
    val current = o.optBoolean("current")
}

class Library(o: JSONObject) {
    val id = o.optLong("id")
    val name = o.str("name") ?: ""
    val type = o.str("type") ?: "movies"
}

class AudioTrack(o: JSONObject) {
    val index = o.optInt("index")
    val codec = o.str("codec")
    val channels = o.optInt("channels", 0)
    val language = o.str("language")
    val title = o.str("title")
    val isDefault = o.optBoolean("default")

    fun label(): String {
        var t = langName(language)
        if (!title.isNullOrBlank()) t += " - $title"
        when (channels) { 2 -> t += " stereo"; 6 -> t += " 5.1"; 8 -> t += " 7.1" }
        if (codec != null) t += " (${codec.uppercase()})"
        return t
    }
}

class SubtitleTrack(o: JSONObject) {
    /** embedded | external | burn (picture subtitles the server draws into the video). */
    val kind = o.str("kind") ?: "embedded"
    val index = o.optInt("index")
    val language = o.str("language")
    val title = o.str("title")
    val forced = o.optBoolean("forced")
    val key get() = "$kind:$index"

    fun label(): String {
        var t = langName(language)
        if (!title.isNullOrBlank()) t += " - $title"
        if (forced) t += " (forced)"
        return t
    }
}

class Item(val json: JSONObject) {
    val id = json.optLong("id")
    val type = json.str("type") ?: ""
    val title = json.str("title") ?: ""
    val year = json.intOrNull("year")
    val index = json.intOrNull("index")
    val parentIndex = json.intOrNull("parentIndex")
    val artist = json.str("artist")
    val duration = json.numOrNull("duration") ?: 0.0
    val position = json.numOrNull("position") ?: 0.0
    val played = json.optBoolean("played")
    val favorite = json.optBoolean("favorite")
    val rating = json.numOrNull("rating")
    val contentRating = json.str("contentRating")
    val genres = json.str("genres")
    val overview = json.str("overview")
    val hasBackdrop = json.optBoolean("hasBackdrop")
    val artv = json.str("artv")
    val childCount = json.intOrNull("childCount")
    val unplayed = json.intOrNull("unplayed")
    val seriesTitle = json.str("seriesTitle")
    val album = json.str("album")
    val albumId = json.optLong("albumId", 0).takeIf { it > 0 }
    val parentId = json.optLong("parentId", 0).takeIf { it > 0 }
    val audioCodec = json.str("audioCodec")
    val container = json.str("container")
    val width = json.intOrNull("width")
    val height = json.intOrNull("height")
    val videoCodec = json.str("videoCodec")

    val audioTracks: List<AudioTrack> by lazy { json.optJSONArray("audioTracks").objects().map { AudioTrack(it) } }
    val subtitles: List<SubtitleTrack> by lazy { json.optJSONArray("subtitles").objects().map { SubtitleTrack(it) } }
    val children: List<Item> by lazy { json.optJSONArray("children").objects().map { Item(it) } }
    val next: Item? by lazy { json.optJSONObject("next")?.let { Item(it) } }
    val nextUp: Item? by lazy { json.optJSONObject("nextUp")?.let { Item(it) } }

    val isPlayable get() = type == "movie" || type == "episode" || type == "track"
    val isVideo get() = type == "movie" || type == "episode"
    val progress: Float get() = if (duration > 0 && position > 0) (position / duration).toFloat().coerceIn(0f, 1f) else 0f

    fun epCode(): String = if (parentIndex != null && index != null) "S$parentIndex:E$index" else ""

    /** One line under a card's title. */
    fun subtitle(): String = when (type) {
        "episode" -> listOfNotNull(seriesTitle, epCode().ifEmpty { null }).joinToString("  ")
        "series" -> if ((unplayed ?: 0) > 0) "$unplayed unwatched" else year?.toString() ?: ""
        "artist" -> childCount?.let { "$it songs" } ?: ""
        "album" -> artist ?: year?.toString() ?: ""
        "track" -> artist ?: ""
        "season" -> childCount?.let { "$it episodes" } ?: ""
        else -> year?.toString() ?: ""
    }

    fun poster(width: Int) = Api.image(id, width, false, artv)
    fun backdrop(width: Int) = Api.image(id, width, hasBackdrop && type != "episode", artv)
}

class HomeRow(val title: String, val items: List<Item>, val wide: Boolean = false, val libraryType: String? = null)

class HomeData(o: JSONObject) {
    val spotlight = o.optJSONArray("spotlight").objects().map { Item(it) }
    val rows: List<HomeRow> = buildList {
        val resume = o.optJSONArray("resume").objects().map { Item(it) }
        if (resume.isNotEmpty()) add(HomeRow("Continue watching", resume, wide = true))
        val nextUp = o.optJSONArray("nextUp").objects().map { Item(it) }
        if (nextUp.isNotEmpty()) add(HomeRow("Next up", nextUp, wide = true))
        for (l in o.optJSONArray("latest").objects()) {
            val items = l.optJSONArray("items").objects().map { Item(it) }
            if (items.isNotEmpty()) add(HomeRow("Latest in ${l.optString("name")}", items, libraryType = l.optString("type")))
        }
        val fav = o.optJSONArray("favorites").objects().map { Item(it) }
        if (fav.isNotEmpty()) add(HomeRow("Favorites", fav))
    }
}

class Chapter(o: JSONObject) {
    val start = o.optDouble("start", 0.0)
    val end = o.optDouble("end", 0.0)
    val title = o.str("title") ?: ""
    /** "intro", "recap" or null. */
    val skip = o.str("skip")
}

fun fmtTime(seconds: Double): String {
    val s = seconds.toLong().coerceAtLeast(0)
    val h = s / 3600
    val m = (s % 3600) / 60
    val sec = s % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, sec) else "%d:%02d".format(m, sec)
}

fun fmtLength(seconds: Double): String {
    val s = seconds.toLong()
    if (s <= 0) return ""
    val h = s / 3600
    val m = (s % 3600) / 60
    return when {
        h > 0 && m > 0 -> "$h h $m min"
        h > 0 -> "$h h"
        m == 0L -> "$s s"
        else -> "$m min"
    }
}

private val LANGS = mapOf(
    "eng" to "English", "en" to "English", "fre" to "French", "fra" to "French", "fr" to "French",
    "ger" to "German", "deu" to "German", "de" to "German", "spa" to "Spanish", "es" to "Spanish",
    "ita" to "Italian", "it" to "Italian", "jpn" to "Japanese", "ja" to "Japanese", "por" to "Portuguese", "pt" to "Portuguese",
    "dut" to "Dutch", "nld" to "Dutch", "nl" to "Dutch", "rus" to "Russian", "ru" to "Russian", "chi" to "Chinese", "zho" to "Chinese", "zh" to "Chinese",
    "kor" to "Korean", "ko" to "Korean", "swe" to "Swedish", "sv" to "Swedish", "nor" to "Norwegian", "no" to "Norwegian",
    "dan" to "Danish", "da" to "Danish", "fin" to "Finnish", "fi" to "Finnish", "pol" to "Polish", "pl" to "Polish", "und" to "Unknown",
)

fun langName(code: String?): String {
    if (code.isNullOrBlank()) return "Unknown"
    return LANGS[code.lowercase()] ?: code.uppercase()
}

private val LANG_GROUPS = listOf(
    setOf("en", "eng"), setOf("fr", "fre", "fra"), setOf("de", "ger", "deu"), setOf("es", "spa"), setOf("it", "ita"),
    setOf("ja", "jpn"), setOf("pt", "por"), setOf("nl", "dut", "nld"), setOf("ru", "rus"), setOf("zh", "chi", "zho"),
    setOf("ko", "kor"), setOf("sv", "swe"), setOf("no", "nor"), setOf("da", "dan"), setOf("fi", "fin"), setOf("pl", "pol"),
)

fun sameLang(a: String?, b: String?): Boolean {
    if (a.isNullOrBlank() || b.isNullOrBlank()) return false
    val x = a.lowercase()
    val y = b.lowercase()
    return x == y || LANG_GROUPS.any { x in it && y in it }
}

/** Same rules as the web and Roku players: pick audio and subtitles from the profile's preferences. */
fun pickTracks(item: Item, me: Me?): Pair<Int, SubtitleTrack?> {
    val audios = item.audioTracks
    val subs = item.subtitles
    val audioPref = me?.audioLanguage ?: ""
    var audio = if (audioPref.isNotEmpty()) audios.indexOfFirst { sameLang(it.language, audioPref) }
    else audios.indexOfFirst { it.isDefault }
    if (audio < 0) audio = 0
    val mode = me?.subtitleMode?.ifEmpty { null } ?: "forced"
    val subLang = me?.subtitleLanguage?.ifEmpty { null } ?: audioPref.ifEmpty { null }
    val audioLang = audios.getOrNull(audio)?.language
    // Text subtitles first; picture subtitles need the video re-encoded.
    val ordered = subs.filter { it.kind != "burn" } + subs.filter { it.kind == "burn" }
    val inLang = ordered.filter { subLang == null || sameLang(it.language, subLang) }
    var forced = inLang.firstOrNull { it.forced }
    if (forced == null && subLang == null) forced = subs.firstOrNull { it.forced }
    val full = inLang.firstOrNull { !it.forced } ?: forced
    val pick = when (mode) {
        "always" -> full
        "auto" -> if (audioLang != null && subLang != null && !sameLang(audioLang, subLang)) full else forced
        "forced" -> forced
        else -> null
    }
    return audio to pick
}
