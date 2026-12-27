package com.cadicarp.silo.tv.data

import kotlinx.serialization.Serializable

// Shapes of the Silo server's JSON. Unknown fields are ignored, so newer servers keep working.

@Serializable
data class Status(val name: String = "", val version: String = "", val setupRequired: Boolean = false, val pairing: Boolean = false, val theme: Theme? = null)

@Serializable
data class LoginResult(val token: String = "", val profiles: Int = 0)

@Serializable
data class Pairing(val code: String = "", val secret: String = "", val expiresIn: Int = 600, val interval: Int = 3)

@Serializable
data class PairPoll(val status: String = "", val token: String? = null, val profiles: Int? = null)

@Serializable
data class Prefs(val audioLanguage: String? = null, val subtitleLanguage: String? = null, val subtitleMode: String? = null, val autoplayNext: Boolean = true, val homeLanguage: String? = null, val animations: Boolean = true)

/** Colors as "#rrggbb", from the server (src/theme.js). */
@Serializable
data class ThemeColors(val bg: String = "", val bg2: String = "", val muted: String = "", val accent: String = "")

@Serializable
data class ThemeChoice(val id: String = "", val label: String = "")

/** Today's look: a season, a holiday, or what the profile picked. With `art`, the server has drawings for it. */
@Serializable
data class Theme(val name: String = "", val colors: ThemeColors = ThemeColors(), val art: Boolean = false, val choice: String = "auto", val choices: List<ThemeChoice> = emptyList())

@Serializable
data class Me(
    val id: Long = 0,
    val username: String = "",
    val displayName: String? = null,
    val isAdmin: Boolean = false,
    val prefs: Prefs = Prefs(),
    val accountId: Long? = null,
    val isProfile: Boolean = false,
    val kid: Boolean = false,
    val profileCount: Int = 0,
    val theme: Theme? = null,
)

@Serializable
data class Profile(
    val id: Long,
    val name: String = "",
    val avatar: String? = null,
    val color: String? = null,
    val kid: Boolean = false,
    val hasPin: Boolean = false,
    val isAccount: Boolean = false,
    val current: Boolean = false,
)

@Serializable
data class Profiles(val profiles: List<Profile> = emptyList())

@Serializable
data class SelectResult(val ok: Boolean = false, val token: String? = null)

@Serializable
data class Library(val id: Long, val name: String = "", val type: String = "")

@Serializable
data class AudioTrack(val index: Int = 0, val codec: String? = null, val channels: Int? = null, val language: String? = null, val title: String? = null, val default: Boolean = false)

@Serializable
data class Subtitle(val kind: String = "", val index: Int = 0, val language: String? = null, val title: String? = null, val forced: Boolean = false)

@Serializable
data class Ancestor(val id: Long, val type: String = "", val title: String = "")

@Serializable
data class Item(
    val id: Long,
    val libraryId: Long? = null,
    val parentId: Long? = null,
    val type: String = "",
    val title: String = "",
    val year: Int? = null,
    val index: Int? = null,
    val parentIndex: Int? = null,
    val artist: String? = null,
    val duration: Double? = null,
    val rating: Double? = null,
    val genres: String? = null,
    val contentRating: String? = null,
    val hasBackdrop: Boolean = false,
    val artv: String? = null,
    val favorite: Boolean = false,
    val position: Double? = null,
    val played: Boolean = false,
    val childCount: Int? = null,
    val unplayed: Int? = null,
    val overview: String? = null,
    val seriesTitle: String? = null,
    val children: List<Item> = emptyList(),
    val nextUp: Item? = null,
    val next: Item? = null,
    val audioTracks: List<AudioTrack> = emptyList(),
    val subtitles: List<Subtitle> = emptyList(),
    val ancestors: List<Ancestor> = emptyList(),
    val width: Int? = null,
    val height: Int? = null,
    val videoCodec: String? = null,
) {
    val isPlayable get() = type == "movie" || type == "episode" || type == "track"
    val isVideo get() = type == "movie" || type == "episode"
    val resumeAt get() = if (!played && (position ?: 0.0) > 30) position ?: 0.0 else 0.0
    val progress: Float
        get() {
            val d = duration ?: return 0f
            val p = position ?: return 0f
            return if (d > 0 && p > 0 && !played) (p / d).toFloat().coerceIn(0f, 1f) else 0f
        }
    val episodeCode get() = if (parentIndex != null && index != null) "S$parentIndex:E$index" else ""
}

@Serializable
data class LatestRow(val id: Long, val name: String = "", val type: String = "", val items: List<Item> = emptyList())

@Serializable
data class Home(
    val spotlight: List<Item> = emptyList(),
    val resume: List<Item> = emptyList(),
    val nextUp: List<Item> = emptyList(),
    val favorites: List<Item> = emptyList(),
    val latest: List<LatestRow> = emptyList(),
)

@Serializable
data class ItemsPage(val total: Int = 0, val items: List<Item> = emptyList())

@Serializable
data class SearchResults(val results: List<Item> = emptyList())

@Serializable
data class Playback(
    val method: String = "",
    val url: String = "",
    val container: String? = null,
    val mime: String? = null,
    val offset: Double = 0.0,
    val sig: String? = null,
)

@Serializable
data class Chapter(val start: Double = 0.0, val end: Double = 0.0, val title: String? = null, val skip: String? = null, val credits: Boolean = false)

@Serializable
data class Chapters(val chapters: List<Chapter> = emptyList())

@Serializable
data class Genre(val name: String = "", val count: Int = 0)
