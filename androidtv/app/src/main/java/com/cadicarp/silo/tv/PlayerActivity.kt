package com.cadicarp.silo.tv

import android.graphics.Color as AndroidColor
import android.content.res.ColorStateList
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.text.format.DateFormat
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.annotation.OptIn
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.offset
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.lifecycleScope
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks as MediaTracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.MediaSession
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.PlayerControlView
import androidx.media3.ui.PlayerView
import androidx.media3.ui.SubtitleView
import androidx.media3.ui.DefaultTimeBar
import androidx.media3.ui.TimeBar
import com.cadicarp.silo.tv.data.Bif
import com.cadicarp.silo.tv.data.WatchNext
import com.cadicarp.silo.tv.ui.formatTime
import kotlinx.coroutines.Dispatchers
import okhttp3.Request
import java.util.concurrent.TimeUnit
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.cadicarp.silo.tv.data.Chapter
import com.cadicarp.silo.tv.data.Chapters
import com.cadicarp.silo.tv.data.Device
import com.cadicarp.silo.tv.data.Item
import com.cadicarp.silo.tv.data.Playback
import com.cadicarp.silo.tv.data.Subtitle
import com.cadicarp.silo.tv.data.Tracks
import com.cadicarp.silo.tv.ui.Accent
import com.cadicarp.silo.tv.ui.EpisodesPanel
import com.cadicarp.silo.tv.ui.SubtitlePanel
import com.cadicarp.silo.tv.ui.LoadingWheel
import com.cadicarp.silo.tv.ui.Muted
import com.cadicarp.silo.tv.ui.Panel
import com.cadicarp.silo.tv.ui.SiloTheme
import com.cadicarp.silo.tv.ui.TextColor
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.Date
import java.util.Locale
import java.util.UUID
import kotlin.math.ceil

/**
 * Plays a movie, an episode or a list of songs with Media3 ExoPlayer.
 * Direct play when the TV can decode the file, otherwise the server's adaptive HLS stream.
 * Reports progress to the server, offers Skip intro on chapters named that way, and Up next at the end of an episode.
 */
@OptIn(UnstableApi::class)
class PlayerActivity : ComponentActivity() {
    companion object {
        const val EXTRA_ID = "id"
        const val EXTRA_FROM_START = "fromStart"
        const val EXTRA_QUEUE = "queue"
        const val STILL_WATCHING_MS = 4 * 3600_000L
    }

    private lateinit var player: ExoPlayer
    private lateinit var view: PlayerView
    private val session = UUID.randomUUID().toString().replace("-", "").take(16)

    private var item: Item? = null
    private var pb: Playback? = null
    private var chapters: List<Chapter> = emptyList()
    private var triedHls = false
    private var tracks: List<Item> = emptyList()
    private var upNextHidden = false // the card only: the next episode still starts at the end
    private var reportJob: Job? = null
    private val consumedKeys = mutableSetOf<Int>()

    private val music = mutableStateOf(false)
    private val skip = mutableStateOf<Chapter?>(null)
    private val upNext = mutableStateOf<Item?>(null)
    private val upNextSeconds = mutableIntStateOf(0)
    private val error = mutableStateOf<String?>(null)
    private val loading = mutableStateOf(true)
    private val buffering = mutableStateOf(false)
    private val nowPlaying = mutableStateOf<Item?>(null)
    private val controls = mutableStateOf(false)
    @Volatile private var bif: Bif? = null
    private val scrub = mutableStateOf<Long?>(null)
    private val preview = mutableStateOf<ImageBitmap?>(null)
    private var mediaSession: MediaSession? = null
    private var timeBar: View? = null
    private val title = mutableStateOf("")

    /** When the remote was last used. After hours without it, ask before playing yet another episode. */
    private var lastTouch = SystemClock.elapsedRealtime()
    private val clock = mutableStateOf("")
    private val waitNext = mutableStateOf<Item?>(null)
    private val panel = mutableStateOf<String?>(null) // "episodes" | "subtitles"
    private var episodesButton: View? = null
    private var subtitlesButton: View? = null

    /** Tracks picked with the player's own menus carry over to the next episode ("off" or a language). */
    private var carryAudio: String? = null
    private var carrySub: String? = null

    /** Seconds the text subtitles are moved by (this video only), and the re-timed track to switch to. */
    private val subShift = mutableDoubleStateOf(0.0)
    private var wantTrack: String? = null
    private var shiftJob: Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val http = DefaultHttpDataSource.Factory()
            .setUserAgent("Silo-GoogleTV/${BuildConfig.VERSION_NAME}")
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(30_000)
        player = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(DefaultDataSource.Factory(this, http)))
            .setSeekBackIncrementMs(10_000)
            .setSeekForwardIncrementMs(30_000)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
            .setHandleAudioBecomingNoisy(true)
            .build()
        player.addListener(listener)
        view = PlayerView(this).apply {
            player = this@PlayerActivity.player
            useController = false // until the first video plays
            setShowSubtitleButton(true)
            controllerShowTimeoutMs = 5_000
            setShutterBackgroundColor(AndroidColor.TRANSPARENT)
            setBackgroundColor(AndroidColor.TRANSPARENT)
            setControllerVisibilityListener(PlayerView.ControllerVisibilityListener { v -> controls.value = v == View.VISIBLE })
        }
        view.subtitleView?.let { applySubtitleLook(it) }
        // Our own buttons, in the row with the player's subtitle and settings buttons.
        view.findViewById<LinearLayout>(androidx.media3.ui.R.id.exo_basic_controls)?.let { bar ->
            episodesButton = controlButton("Episodes") { panel.value = "episodes" }.also { b -> bar.addView(b, 0) }
            subtitlesButton = controlButton("Subtitle style") { panel.value = "subtitles" }.also { b -> bar.addView(b, 1) }
        }
        // Thumbnails above the seek bar while scrubbing (from the server's BIF file).
        timeBar = view.findViewById(androidx.media3.ui.R.id.exo_progress)
        (timeBar as? DefaultTimeBar)?.setKeyTimeIncrement(10_000) // 10 s per press; holding the button speeds through
        (timeBar as? TimeBar)?.addListener(object : TimeBar.OnScrubListener {
            override fun onScrubStart(timeBar: TimeBar, position: Long) = showPreview(position)
            override fun onScrubMove(timeBar: TimeBar, position: Long) = showPreview(position)
            override fun onScrubStop(timeBar: TimeBar, position: Long, canceled: Boolean) { scrub.value = null }
        })
        // Lets Google Assistant ("pause"), the TV's own remote over HDMI-CEC and media keys control playback.
        mediaSession = runCatching { MediaSession.Builder(this, player).setId(session).build() }.getOrNull()
        setContent { SiloTheme { PlayerUi() } }
        stayAwake()

        // Opened from Google TV's Continue watching row (silo://play/<id>) or from inside the app.
        val id = intent.data?.takeIf { it.scheme == "silo" }?.lastPathSegment?.toLongOrNull() ?: intent.getLongExtra(EXTRA_ID, 0)
        val fromStart = intent.getBooleanExtra(EXTRA_FROM_START, false)
        lifecycleScope.launch { load(id, fromStart) }
        lifecycleScope.launch {
            while (true) {
                delay(500)
                stayAwake()
                tick()
            }
        }
    }

    private fun controlButton(label: String, onClick: () -> Unit) = TextView(this).apply {
        val dp = resources.displayMetrics.density
        text = label
        textSize = 14f
        gravity = Gravity.CENTER
        visibility = View.GONE
        isFocusable = true
        isClickable = true
        val on = intArrayOf(android.R.attr.state_focused)
        setTextColor(ColorStateList(arrayOf(on, intArrayOf()), intArrayOf(AndroidColor.rgb(0x1B, 0x1D, 0x22), AndroidColor.WHITE)))
        background = StateListDrawable().apply {
            addState(on, GradientDrawable().apply { cornerRadius = 20 * dp; setColor(AndroidColor.rgb(0xEC, 0xEA, 0xE6)) })
        }
        setPadding((14 * dp).toInt(), 0, (14 * dp).toInt(), 0)
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, (36 * dp).toInt()).apply { gravity = Gravity.CENTER_VERTICAL; marginEnd = (6 * dp).toInt() }
        setOnClickListener { onClick() }
    }

    /** Size and background chosen on this TV; anything not chosen follows the TV's own caption settings. */
    private fun applySubtitleLook(v: SubtitleView) {
        v.setUserDefaultStyle()
        v.setUserDefaultTextSize()
        val scale = when (App.settings.subtitleSize) { "s" -> 0.75f; "m" -> 1f; "l" -> 1.35f; "xl" -> 1.75f; else -> null }
        if (scale != null) v.setFractionalTextSize(SubtitleView.DEFAULT_TEXT_SIZE_FRACTION * scale)
        val (back, edge) = when (App.settings.subtitleBack) {
            "box" -> AndroidColor.argb(170, 0, 0, 0) to CaptionStyleCompat.EDGE_TYPE_NONE
            "solid" -> AndroidColor.BLACK to CaptionStyleCompat.EDGE_TYPE_NONE
            "outline" -> AndroidColor.TRANSPARENT to CaptionStyleCompat.EDGE_TYPE_OUTLINE
            else -> null to 0
        }
        if (back != null) v.setStyle(CaptionStyleCompat(AndroidColor.WHITE, back, AndroidColor.TRANSPARENT, edge, AndroidColor.BLACK, null))
        v.setApplyEmbeddedFontSizes(scale == null)
        v.setApplyEmbeddedStyles(scale == null && back == null)
    }

    // ---------- loading ----------

    /**
     * Android's player brings its controls up by itself whenever a video ends or stops. Between videos they would lie
     * over the picture for nothing, so they are put away until the next one plays.
     */
    private fun hideControls() {
        view.findViewById<PlayerControlView>(androidx.media3.ui.R.id.exo_controller)?.hideImmediately()
        view.useController = false
        controls.value = false
        scrub.value = null
    }

    private fun showLoading() {
        hideControls()
        skip.value = null
        upNext.value = null
        loading.value = true
    }

    private fun loaded() {
        loading.value = false
        view.useController = true
    }

    private suspend fun load(id: Long, fromStart: Boolean) {
        showLoading()
        error.value = null
        upNextHidden = false
        triedHls = false
        waitNext.value = null
        shiftJob?.cancel()
        subShift.doubleValue = 0.0
        try {
            val it: Item = App.api.get("/api/items/$id")
            item = it
            episodesButton?.visibility = if (it.type == "episode") View.VISIBLE else View.GONE
            subtitlesButton?.visibility = if (it.subtitles.any { s -> s.kind != "burn" }) View.VISIBLE else View.GONE
            if (it.type == "track") {
                playMusic(intent.getLongArrayExtra(EXTRA_QUEUE)?.toList() ?: listOf(id))
            } else {
                music.value = false
                title.value = titleOf(it)
                chapters = runCatching { App.api.get<Chapters>("/api/items/$id/chapters").chapters }.getOrDefault(emptyList())
                startVideo(it, if (fromStart) 0.0 else it.resumeAt, if (App.settings.directPlay) "auto" else "hls")
            }
        } catch (e: Exception) {
            error.value = e.message ?: "Couldn't play this"
        }
        // The loading wheel goes away when the video is ready to play (see the player's listener).
    }

    /** Remembers tracks the viewer switched to in the player's menus, before they are reset for the next stream. */
    private fun keepChoices() {
        val p = player.trackSelectionParameters
        // The subtitle menu's "None" clears the choice and ignores every flag but "forced".
        if (C.TRACK_TYPE_TEXT in p.disabledTrackTypes || p.ignoredTextSelectionFlags == C.SELECTION_FLAG_FORCED.inv()) carrySub = "off"
        for (g in player.currentTracks.groups) {
            if (!p.overrides.containsKey(g.mediaTrackGroup)) continue
            val i = (0 until g.length).firstOrNull { x -> g.isTrackSelected(x) } ?: continue
            val lang = g.getTrackFormat(i).language ?: continue
            if (g.type == C.TRACK_TYPE_TEXT) carrySub = lang
            if (g.type == C.TRACK_TYPE_AUDIO) carryAudio = lang
        }
    }

    private fun pickTracks(it: Item): Tracks.Pick {
        val p = Tracks.pick(it, App.me?.prefs)
        val audio = carryAudio?.let { l -> it.audioTracks.indexOfFirst { a -> Tracks.sameLang(a.language, l) } }?.takeIf { i -> i >= 0 } ?: p.audio
        val sub = when (val c = carrySub) {
            null -> p.sub
            "off" -> null
            else -> it.subtitles.filter { s -> s.kind != "burn" && Tracks.sameLang(s.language, c) }.minByOrNull { s -> if (s.forced) 1 else 0 } ?: p.sub
        }
        return Tracks.Pick(audio, sub)
    }

    private suspend fun startVideo(it: Item, startSeconds: Double, mode: String) {
        keepChoices()
        val pick = pickTracks(it)
        val shift = subShift.doubleValue
        var q = App.caps + "&s=$session&audio=${pick.audio}&mode=$mode"
        pick.sub?.takeIf { s -> s.kind == "burn" }?.let { s -> q += "&burn=${s.index}" }
        val p: Playback = App.api.get("/api/items/${it.id}/playback?$q")
        pb = p
        val hls = p.method == "hls"

        // Text subtitles are loaded alongside the video as WebVTT. In direct play the file's own subtitle tracks
        // are read by the player, so only separate subtitle files are added; the HLS stream has none, so all are added.
        val subs = mutableListOf<MediaItem.SubtitleConfiguration>()
        if (p.sig != null) for (s in it.subtitles) {
            val picked = pick.sub?.let { ps -> ps.kind == s.kind && ps.index == s.index } == true
            // A re-timed track always comes from the server, also when the file has its own copy.
            if (s.kind == "burn" || (!hls && s.kind != "external" && !(picked && shift != 0.0))) continue
            subs += MediaItem.SubtitleConfiguration.Builder(Uri.parse(App.api.abs("/api/items/${it.id}/subtitles/${s.kind}/${s.index}.vtt?${p.sig}" + if (shift != 0.0) "&shift=$shift" else "")))
                .setMimeType(MimeTypes.TEXT_VTT)
                .setLanguage(s.language)
                .setLabel(subLabel(s))
                .setId("${s.kind}${s.index}")
                .setSelectionFlags(if (picked) C.SELECTION_FLAG_DEFAULT else 0)
                .build()
        }
        val params = player.trackSelectionParameters.buildUpon().clearOverrides().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
        val ps = pick.sub
        wantTrack = if (shift != 0.0 && ps != null && ps.kind != "burn") "${ps.kind}${ps.index}" else null
        params.setPreferredTextLanguage(if (!hls && shift == 0.0 && ps?.kind == "embedded") ps?.language else null)
        // No subtitle wanted: don't let a file's "default" flag turn one on.
        params.setIgnoredTextSelectionFlags(if (ps == null) C.SELECTION_FLAG_DEFAULT or C.SELECTION_FLAG_FORCED else 0)
        params.setPreferredAudioLanguage(if (!hls) it.audioTracks.getOrNull(pick.audio)?.language else null)
        player.trackSelectionParameters = params.build()

        val media = MediaItem.Builder()
            .setUri(App.api.abs(p.url))
            .setMediaId(it.id.toString())
            .setMimeType(if (hls) MimeTypes.APPLICATION_M3U8 else null)
            .setSubtitleConfigurations(subs)
            .setMediaMetadata(MediaMetadata.Builder().setTitle(titleOf(it)).build())
            .build()
        player.setMediaItem(media, (startSeconds * 1000).toLong())
        player.prepare()
        player.playWhenReady = true
        startReporting()
        if (bifFor != it.id) loadBif(it.id, p.sig)
    }

    /** Moves the subtitles by `by` seconds (null: back in step). The stream restarts once, a moment after the last press. */
    private fun shiftSubtitles(by: Double?) {
        subShift.doubleValue = if (by == null) 0.0 else Math.round((subShift.doubleValue + by) * 100) / 100.0
        shiftJob?.cancel()
        shiftJob = lifecycleScope.launch {
            delay(900)
            val it = item ?: return@launch
            val at = player.currentPosition / 1000.0
            runCatching { startVideo(it, at, if (pb?.method == "hls") "hls" else "auto") }.onFailure { x -> error.value = x.message ?: "Playback failed" }
        }
    }

    private var bifFor = 0L
    private fun loadBif(id: Long, sig: String?) {
        bif = null
        bifFor = id
        if (sig == null) return
        lifecycleScope.launch(Dispatchers.IO) {
            // The server makes the thumbnails the first time a title plays on a TV, which can take a while.
            val client = App.api.http.newBuilder().readTimeout(5, TimeUnit.MINUTES).build()
            val b = runCatching {
                client.newCall(Request.Builder().url(App.api.abs("/api/items/$id/trickplay.bif?$sig")).build()).execute().use { r ->
                    if (r.isSuccessful) r.body?.bytes()?.let { bytes -> Bif(bytes) } else null
                }
            }.getOrNull()
            if (b != null && item?.id == id) bif = b
        }
    }

    private fun showPreview(position: Long) {
        scrub.value = position
        preview.value = bif?.frameAt(position)?.asImageBitmap()
    }

    private suspend fun playMusic(ids: List<Long>) {
        music.value = true
        val items = coroutineScope { ids.map { id -> async { App.api.get<Item>("/api/items/$id") } }.awaitAll() }
        val playbacks = coroutineScope {
            items.map { t -> async { App.api.get<Playback>("/api/items/${t.id}/playback?${App.caps}&s=$session&mode=auto") } }.awaitAll()
        }
        tracks = items
        val media = items.zip(playbacks).map { (t, p) ->
            MediaItem.Builder()
                .setUri(App.api.abs(p.url))
                .setMediaId(t.id.toString())
                .setMediaMetadata(
                    MediaMetadata.Builder().setTitle(t.title).setArtist(t.artist)
                        .setArtworkUri(Uri.parse(App.api.imageUrl(t.id, 600, version = t.artv))).build(),
                )
                .build()
        }
        nowPlaying.value = items.firstOrNull()
        // No picture: hide the video surface so the cover art behind it shows through.
        view.videoSurfaceView?.visibility = View.GONE
        player.setMediaItems(media, 0, 0)
        player.prepare()
        player.playWhenReady = true
        loaded()
        view.controllerShowTimeoutMs = 0
        view.setControllerHideOnTouch(false)
        view.showController()
    }

    private val listener = object : Player.Listener {
        override fun onPlayerError(e: PlaybackException) {
            val it = item
            val p = pb
            // The TV said it could decode the file but couldn't: fall back to the server's stream from the same spot.
            if (!music.value && it != null && p != null && p.method == "direct" && !triedHls) {
                triedHls = true
                val at = player.currentPosition / 1000.0
                showLoading()
                lifecycleScope.launch { runCatching { startVideo(it, at, "hls") }.onFailure { x -> error.value = x.message ?: "Playback failed" } }
                return
            }
            error.value = "Playback failed (${e.errorCodeName})"
        }

        override fun onPlaybackStateChanged(state: Int) {
            buffering.value = state == Player.STATE_BUFFERING
            if (state == Player.STATE_READY && loading.value) loaded()
            if (state == Player.STATE_ENDED && !music.value) finished()
            if (state == Player.STATE_ENDED && music.value) finish()
        }

        override fun onTracksChanged(tracks: MediaTracks) {
            // Side-loaded tracks keep the id we gave them, behind a prefix added when the sources are merged.
            val want = wantTrack ?: return
            for (g in tracks.groups) {
                if (g.type != C.TRACK_TYPE_TEXT) continue
                val i = (0 until g.length).firstOrNull { x -> g.getTrackFormat(x).id?.substringAfterLast(':') == want } ?: continue
                wantTrack = null
                player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
                    .setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, i)).build()
                return
            }
        }

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            if (music.value) nowPlaying.value = tracks.firstOrNull { t -> t.id.toString() == mediaItem?.mediaId }
        }
    }

    /**
     * No screensaver while the player is open, except when it waits for an answer ("Are you still watching?") or shows an
     * error. Set on the window itself, and checked twice a second, so nothing in the interface can switch it off.
     */
    private fun stayAwake() {
        val flag = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
        val want = waitNext.value == null && error.value == null
        if ((window.attributes.flags and flag != 0) == want) return
        if (want) window.addFlags(flag) else window.clearFlags(flag)
    }

    // ---------- Skip intro, Up next, progress ----------

    private fun tick() {
        val it = item ?: return
        if (music.value || loading.value || error.value != null) return
        val pos = player.currentPosition / 1000.0
        val dur = player.duration.takeIf { d -> d > 0 }?.div(1000.0) ?: it.duration ?: 0.0
        // The time now and when this will be over, at the current speed.
        val time = DateFormat.getTimeFormat(this)
        val left = (dur - pos) / player.playbackParameters.speed.coerceAtLeast(0.1f)
        clock.value = time.format(Date()) + if (left > 60) "  ·  Ends at ${time.format(Date(System.currentTimeMillis() + (left * 1000).toLong()))}" else ""
        skip.value = chapters.firstOrNull { c -> c.skip != null && pos >= c.start && pos < c.end - 2 }
        val n = it.next
        if (it.type == "episode" && n != null && !upNextHidden && dur > 60 && player.playbackState != Player.STATE_ENDED) {
            val credits = chapters.lastOrNull { c -> (c.credits || c.title?.contains("credit", ignoreCase = true) == true) && c.start > dur * 0.5 }?.start
            val showAt = minOf(credits ?: Double.MAX_VALUE, dur - 15)
            if (pos >= showAt) {
                upNext.value = n
                upNextSeconds.intValue = ceil(dur - pos).toInt().coerceAtLeast(0)
            } else {
                upNext.value = null
            }
        } else {
            upNext.value = null
        }
    }

    private fun startReporting() {
        reportJob?.cancel()
        reportJob = lifecycleScope.launch {
            while (true) {
                delay(10_000)
                if (player.playbackState == Player.STATE_READY || player.playbackState == Player.STATE_BUFFERING) {
                    report(if (player.isPlaying) "playing" else "paused")
                }
            }
        }
    }

    private fun report(state: String, at: Double? = null) {
        val it = item ?: return
        val p = pb ?: return
        if (music.value) return
        val pos = at ?: (player.currentPosition / 1000.0)
        App.lastReport = App.scope.launch {
            runCatching {
                App.api.send("POST", "/api/items/${it.id}/progress", mapOf("position" to pos, "state" to state, "method" to p.method, "client" to Device.name))
            }
        }
    }

    private fun stopHls() {
        if (pb?.method != "hls") return
        val s = session
        App.scope.launch { runCatching { App.api.send("POST", "/api/hls/stop", mapOf("s" to s)) } }
    }

    private fun finished() {
        val it = item ?: return
        hideControls()
        report("stopped", at = it.duration ?: (player.duration / 1000.0))
        stopHls()
        val n = it.next
        if (it.type != "episode" || n == null) return finish()
        if (App.me?.prefs?.autoplayNext != false && SystemClock.elapsedRealtime() - lastTouch < STILL_WATCHING_MS) return playNext(n, alreadyReported = true)
        // Wait for OK. The screen may go to sleep or show the screensaver meanwhile.
        panel.value = null
        waitNext.value = n
    }

    private fun playNext(next: Item, alreadyReported: Boolean = false) {
        if (!alreadyReported) {
            report("stopped")
            stopHls()
        }
        showLoading()
        reportJob?.cancel()
        player.stop()
        pb = null
        lifecycleScope.launch { load(next.id, fromStart = false) }
    }

    /** Leaving: say where it stopped before the page underneath comes back, so that page can already show it. */
    override fun onPause() {
        super.onPause()
        if (isFinishing && (player.playbackState == Player.STATE_READY || player.playbackState == Player.STATE_BUFFERING)) report("stopped")
    }

    override fun onStop() {
        super.onStop()
        if (!isFinishing && (player.playbackState == Player.STATE_READY || player.playbackState == Player.STATE_BUFFERING)) report("stopped")
        player.pause()
        // Waiting for OK between two episodes: the question is still there when the screensaver ends or the TV comes back on.
        if (waitNext.value != null && !isFinishing) return
        // Pressing Home closes a video, so the server isn't left converting it for nobody.
        if (!music.value && !isChangingConfigurations) finish()
    }

    override fun onDestroy() {
        stopHls()
        reportJob?.cancel()
        mediaSession?.release()
        player.release()
        WatchNext.refreshSoon(applicationContext)
        super.onDestroy()
    }

    // ---------- remote control ----------

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val code = event.keyCode
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) lastTouch = SystemClock.elapsedRealtime()
        if (event.action == KeyEvent.ACTION_UP && consumedKeys.remove(code)) return true
        if (event.action != KeyEvent.ACTION_DOWN) return view.dispatchKeyEvent(event) || super.dispatchKeyEvent(event)
        if (error.value != null) return super.dispatchKeyEvent(event)

        val ok = code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER || code == KeyEvent.KEYCODE_NUMPAD_ENTER || code == KeyEvent.KEYCODE_BUTTON_A
        fun consume(action: () -> Unit): Boolean {
            if (event.repeatCount == 0) action()
            consumedKeys += code
            return true
        }
        waitNext.value?.let { n ->
            if (ok || code == KeyEvent.KEYCODE_MEDIA_PLAY || code == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) return consume { playNext(n, alreadyReported = true) }
            if (code == KeyEvent.KEYCODE_BACK) return consume { finish() }
            return super.dispatchKeyEvent(event)
        }
        if (ok && !controls.value) {
            skip.value?.let { c -> return consume { player.seekTo((c.end * 1000).toLong()); skip.value = null } }
            upNext.value?.let { n -> return consume { playNext(n) } }
        }
        // Left / Right while watching: straight onto the seek bar, with thumbnails, as on other TV apps.
        val seekKey = code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT
        val bar = timeBar
        if (seekKey && !music.value && !loading.value && !controls.value && bar != null && player.isCommandAvailable(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)) {
            view.showController()
            bar.requestFocus()
            return bar.dispatchKeyEvent(event) || super.dispatchKeyEvent(event)
        }
        // Down from the seek bar: the first of our buttons under it, rather than whichever is nearest.
        if (code == KeyEvent.KEYCODE_DPAD_DOWN && controls.value && bar?.isFocused == true) {
            val button = listOfNotNull(episodesButton, subtitlesButton).firstOrNull { b -> b.isShown }
            if (button != null && button.requestFocus()) {
                consumedKeys += code
                view.showController() // restarts the timer that hides the controls
                return true
            }
        }
        if (code == KeyEvent.KEYCODE_BACK) {
            if (!music.value && controls.value) return consume { view.hideController() }
            if (upNext.value != null) return consume { upNextHidden = true; upNext.value = null }
            return super.dispatchKeyEvent(event)
        }
        return view.dispatchKeyEvent(event) || super.dispatchKeyEvent(event)
    }

    // ---------- on screen ----------

    @kotlin.OptIn(ExperimentalComposeUiApi::class)
    @Composable
    private fun PlayerUi() {
        Box(Modifier.fillMaxSize().background(Color.Black).semantics { testTagsAsResourceId = true }.testTag(if (music.value) "screen-music-player" else "screen-player")) {
            if (music.value) nowPlaying.value?.let { MusicArt(it) }
            AndroidView(factory = { view }, modifier = Modifier.fillMaxSize())

            if (controls.value && !music.value && title.value.isNotEmpty()) {
                Box(Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.7f), Color.Transparent)))) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 48.dp, vertical = 24.dp), horizontalArrangement = Arrangement.spacedBy(24.dp)) {
                        Text(title.value, color = TextColor, fontSize = 20.sp, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                        Text(clock.value, color = TextColor.copy(alpha = 0.8f), fontSize = 14.sp, modifier = Modifier.padding(top = 4.dp))
                    }
                }
            }
            val s = skip.value
            if (s != null && !controls.value) {
                Pill(when (s.skip) { "recap" -> "Skip recap"; "sponsor" -> "Skip sponsor"; else -> "Skip intro" }, "OK", Modifier.align(Alignment.BottomEnd).padding(end = 48.dp, bottom = 48.dp))
            }
            val waiting = waitNext.value
            val n = waiting ?: upNext.value
            if (n != null && (waiting != null || !controls.value)) {
                Row(
                    Modifier.align(Alignment.BottomEnd).padding(end = 48.dp, bottom = 48.dp).width(420.dp)
                        .clip(RoundedCornerShape(12.dp)).background(Panel.copy(alpha = 0.95f)).padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    AsyncImage(
                        model = App.api.imageUrl(n.id, 320, version = n.artv), contentDescription = null, contentScale = ContentScale.Crop,
                        modifier = Modifier.width(140.dp).height(79.dp).clip(RoundedCornerShape(6.dp)),
                    )
                    Spacer(Modifier.width(14.dp))
                    Column {
                        val auto = App.me?.prefs?.autoplayNext != false
                        Text(if (waiting != null && auto) "Are you still watching?" else if (waiting != null || !auto) "Up next" else "Up next in ${upNextSeconds.intValue}", color = Accent, fontSize = 13.sp)
                        Text("${n.episodeCode}  ${n.title}", color = TextColor, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Text(if (waiting != null) "OK to play  ·  Back to stop" else "OK to play now  ·  Back to hide", color = Muted, fontSize = 12.sp)
                    }
                }
            }
            val pos = scrub.value
            val img = preview.value
            if (pos != null && img != null) {
                BoxWithConstraints(Modifier.fillMaxSize()) {
                    val w = 224.dp
                    val h = w * img.height / img.width
                    val dur = player.duration.takeIf { d -> d > 0 } ?: 1L
                    val frac = (pos.toFloat() / dur).coerceIn(0f, 1f)
                    val x = (8.dp + (maxWidth - 16.dp) * frac - w / 2).coerceIn(8.dp, maxWidth - w - 8.dp)
                    Column(Modifier.align(Alignment.BottomStart).offset(x = x).padding(bottom = 92.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        Image(img, null, Modifier.width(w).height(h).clip(RoundedCornerShape(6.dp)).border(2.dp, Color.White, RoundedCornerShape(6.dp)))
                        Text(formatTime(pos / 1000.0), color = TextColor, fontSize = 14.sp, modifier = Modifier.padding(top = 4.dp))
                    }
                }
            }
            val e = error.value
            if (e != null) {
                Column(Modifier.align(Alignment.Center).clip(RoundedCornerShape(12.dp)).background(Panel).padding(28.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(e, color = TextColor, fontSize = 17.sp)
                    Spacer(Modifier.height(8.dp))
                    Text("Press Back to return", color = Muted, fontSize = 14.sp)
                }
            } else if (loading.value) {
                Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) { LoadingWheel() }
            } else if (buffering.value && !music.value && !controls.value && waitNext.value == null) {
                // The connection can't keep up, or a jump takes a while. Not for the short stops nobody notices.
                var slow by remember { mutableStateOf(false) }
                LaunchedEffect(Unit) { delay(600); slow = true }
                if (slow) LoadingWheel(Modifier.align(Alignment.Center))
            }
            val current = item
            if (panel.value == "episodes" && current != null) {
                EpisodesPanel(current, onPick = { ep -> panel.value = null; lastTouch = SystemClock.elapsedRealtime(); playNext(ep) }, onDismiss = { panel.value = null })
            }
            if (panel.value == "subtitles") {
                SubtitlePanel(
                    shift = subShift.doubleValue,
                    onLook = { view.subtitleView?.let { v -> applySubtitleLook(v) } },
                    onShift = ::shiftSubtitles,
                    onDismiss = { panel.value = null; lastTouch = SystemClock.elapsedRealtime() },
                )
            }
        }
    }

    @Composable
    private fun MusicArt(t: Item) {
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Panel, Color.Black)))) {
            // Above the player's buttons, which sit in the middle of the screen.
            Row(Modifier.align(Alignment.TopCenter).padding(top = 36.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(32.dp)) {
                AsyncImage(
                    model = App.api.imageUrl(t.id, 600, version = t.artv), contentDescription = null, contentScale = ContentScale.Crop,
                    modifier = Modifier.size(180.dp).clip(RoundedCornerShape(10.dp)),
                )
                Column(Modifier.width(360.dp)) {
                    com.cadicarp.silo.tv.ui.Title(t.title, 36.sp, maxLines = 2)
                    t.artist?.let { a -> Text(a, color = Accent, fontSize = 18.sp) }
                    val i = tracks.indexOfFirst { x -> x.id == t.id }
                    if (tracks.size > 1 && i >= 0) Text("${i + 1} of ${tracks.size}", color = Muted, fontSize = 14.sp)
                }
            }
        }
    }

    @Composable
    private fun Pill(label: String, key: String, modifier: Modifier) {
        Row(
            modifier.clip(RoundedCornerShape(50)).background(TextColor).padding(horizontal = 20.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(label, color = Color(0xFF1B1D22), fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.width(10.dp))
            Text(key, color = Color(0xFF1B1D22).copy(alpha = 0.6f), fontSize = 13.sp)
        }
    }

    private fun titleOf(it: Item): String =
        if (it.type == "episode") listOfNotNull(it.seriesTitle, it.episodeCode.ifEmpty { null }, it.title).joinToString("  ·  ") else it.title

    private fun subLabel(s: Subtitle): String {
        val lang = s.language?.let { l -> Locale.forLanguageTag(l).displayLanguage.takeIf { d -> d.isNotBlank() && d != l } ?: l.uppercase() } ?: "Unknown"
        return listOfNotNull(lang, s.title?.takeIf { t -> t.isNotBlank() }, if (s.forced) "forced" else null).joinToString(" · ")
    }
}
