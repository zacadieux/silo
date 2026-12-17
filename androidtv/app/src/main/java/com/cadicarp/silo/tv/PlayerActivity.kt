package com.cadicarp.silo.tv

import android.graphics.Color as AndroidColor
import android.net.Uri
import android.os.Bundle
import android.view.KeyEvent
import android.view.View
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
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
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
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.MediaSession
import androidx.media3.ui.PlayerView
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
    }

    private lateinit var player: ExoPlayer
    private lateinit var view: PlayerView
    private val session = UUID.randomUUID().toString().replace("-", "").take(16)

    private var item: Item? = null
    private var pb: Playback? = null
    private var chapters: List<Chapter> = emptyList()
    private var triedHls = false
    private var tracks: List<Item> = emptyList()
    private var upNextDismissed = false
    private var reportJob: Job? = null
    private val consumedKeys = mutableSetOf<Int>()

    private val music = mutableStateOf(false)
    private val skip = mutableStateOf<Chapter?>(null)
    private val upNext = mutableStateOf<Item?>(null)
    private val upNextSeconds = mutableIntStateOf(0)
    private val error = mutableStateOf<String?>(null)
    private val loading = mutableStateOf(true)
    private val nowPlaying = mutableStateOf<Item?>(null)
    private val controls = mutableStateOf(false)
    @Volatile private var bif: Bif? = null
    private val scrub = mutableStateOf<Long?>(null)
    private val preview = mutableStateOf<ImageBitmap?>(null)
    private var mediaSession: MediaSession? = null
    private var timeBar: View? = null
    private val title = mutableStateOf("")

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
            useController = true
            setShowSubtitleButton(true)
            controllerShowTimeoutMs = 4_000
            keepScreenOn = true
            setShutterBackgroundColor(AndroidColor.TRANSPARENT)
            setBackgroundColor(AndroidColor.TRANSPARENT)
            setControllerVisibilityListener(PlayerView.ControllerVisibilityListener { v -> controls.value = v == View.VISIBLE })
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

        // Opened from Google TV's Continue watching row (silo://play/<id>) or from inside the app.
        val id = intent.data?.takeIf { it.scheme == "silo" }?.lastPathSegment?.toLongOrNull() ?: intent.getLongExtra(EXTRA_ID, 0)
        val fromStart = intent.getBooleanExtra(EXTRA_FROM_START, false)
        lifecycleScope.launch { load(id, fromStart) }
        lifecycleScope.launch {
            while (true) {
                delay(500)
                tick()
            }
        }
    }

    // ---------- loading ----------

    private suspend fun load(id: Long, fromStart: Boolean) {
        loading.value = true
        error.value = null
        skip.value = null
        upNext.value = null
        upNextDismissed = false
        triedHls = false
        try {
            val it: Item = App.api.get("/api/items/$id")
            item = it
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
        } finally {
            loading.value = false
        }
    }

    private suspend fun startVideo(it: Item, startSeconds: Double, mode: String) {
        val pick = Tracks.pick(it, App.me?.prefs)
        var q = App.caps + "&s=$session&audio=${pick.audio}&mode=$mode"
        pick.sub?.takeIf { s -> s.kind == "burn" }?.let { s -> q += "&burn=${s.index}" }
        val p: Playback = App.api.get("/api/items/${it.id}/playback?$q")
        pb = p
        val hls = p.method == "hls"

        // Text subtitles are loaded alongside the video as WebVTT. In direct play the file's own subtitle tracks
        // are read by the player, so only separate subtitle files are added; the HLS stream has none, so all are added.
        val subs = mutableListOf<MediaItem.SubtitleConfiguration>()
        if (p.sig != null) for (s in it.subtitles) {
            if (s.kind == "burn" || (!hls && s.kind != "external")) continue
            val picked = pick.sub?.let { ps -> ps.kind == s.kind && ps.index == s.index } == true
            subs += MediaItem.SubtitleConfiguration.Builder(Uri.parse(App.api.abs("/api/items/${it.id}/subtitles/${s.kind}/${s.index}.vtt?${p.sig}")))
                .setMimeType(MimeTypes.TEXT_VTT)
                .setLanguage(s.language)
                .setLabel(subLabel(s))
                .setId("${s.kind}${s.index}")
                .setSelectionFlags(if (picked) C.SELECTION_FLAG_DEFAULT else 0)
                .build()
        }
        val params = player.trackSelectionParameters.buildUpon()
        val ps = pick.sub
        params.setPreferredTextLanguage(if (!hls && ps?.kind == "embedded") ps?.language else null)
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
        loadBif(it.id, p.sig)
    }

    private fun loadBif(id: Long, sig: String?) {
        bif = null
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
                lifecycleScope.launch { runCatching { startVideo(it, at, "hls") }.onFailure { x -> error.value = x.message ?: "Playback failed" } }
                return
            }
            error.value = "Playback failed (${e.errorCodeName})"
        }

        override fun onPlaybackStateChanged(state: Int) {
            if (state == Player.STATE_ENDED && !music.value) finished()
            if (state == Player.STATE_ENDED && music.value) finish()
        }

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            if (music.value) nowPlaying.value = tracks.firstOrNull { t -> t.id.toString() == mediaItem?.mediaId }
        }
    }

    // ---------- Skip intro, Up next, progress ----------

    private fun tick() {
        val it = item ?: return
        if (music.value || error.value != null) return
        val pos = player.currentPosition / 1000.0
        val dur = player.duration.takeIf { d -> d > 0 }?.div(1000.0) ?: it.duration ?: 0.0
        skip.value = chapters.firstOrNull { c -> c.skip != null && pos >= c.start && pos < c.end - 2 }
        val n = it.next
        if (it.type == "episode" && n != null && !upNextDismissed && dur > 60 && player.playbackState != Player.STATE_ENDED) {
            val credits = chapters.lastOrNull { c -> c.title?.contains("credit", ignoreCase = true) == true && c.start > dur * 0.7 }?.start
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
        App.scope.launch {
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
        report("stopped", at = it.duration ?: (player.duration / 1000.0))
        stopHls()
        val n = it.next
        if (it.type == "episode" && n != null && !upNextDismissed) playNext(n, alreadyReported = true) else finish()
    }

    private fun playNext(next: Item, alreadyReported: Boolean = false) {
        if (!alreadyReported) {
            report("stopped")
            stopHls()
        }
        reportJob?.cancel()
        player.stop()
        pb = null
        lifecycleScope.launch { load(next.id, fromStart = false) }
    }

    override fun onStop() {
        super.onStop()
        if (player.playbackState == Player.STATE_READY || player.playbackState == Player.STATE_BUFFERING) report("stopped")
        player.pause()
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
        if (event.action == KeyEvent.ACTION_UP && consumedKeys.remove(code)) return true
        if (event.action != KeyEvent.ACTION_DOWN) return view.dispatchKeyEvent(event) || super.dispatchKeyEvent(event)
        if (error.value != null) return super.dispatchKeyEvent(event)

        val ok = code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER || code == KeyEvent.KEYCODE_NUMPAD_ENTER || code == KeyEvent.KEYCODE_BUTTON_A
        fun consume(action: () -> Unit): Boolean {
            if (event.repeatCount == 0) action()
            consumedKeys += code
            return true
        }
        if (ok && !controls.value) {
            skip.value?.let { c -> return consume { player.seekTo((c.end * 1000).toLong()); skip.value = null } }
            upNext.value?.let { n -> return consume { playNext(n) } }
        }
        // Left / Right while watching: straight onto the seek bar, with thumbnails, as on other TV apps.
        val seekKey = code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT
        val bar = timeBar
        if (seekKey && !music.value && !controls.value && bar != null && player.isCommandAvailable(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)) {
            view.showController()
            bar.requestFocus()
            return bar.dispatchKeyEvent(event) || super.dispatchKeyEvent(event)
        }
        if (code == KeyEvent.KEYCODE_BACK) {
            if (upNext.value != null) return consume { upNextDismissed = true; upNext.value = null }
            if (!music.value && controls.value) return consume { view.hideController() }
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
                    Text(title.value, color = TextColor, fontSize = 20.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 48.dp, vertical = 24.dp))
                }
            }
            val s = skip.value
            if (s != null && !controls.value) {
                Pill(if (s.skip == "recap") "Skip recap" else "Skip intro", "OK", Modifier.align(Alignment.BottomEnd).padding(end = 48.dp, bottom = 48.dp))
            }
            val n = upNext.value
            if (n != null && !controls.value) {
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
                        Text("Up next in ${upNextSeconds.intValue}", color = Accent, fontSize = 13.sp)
                        Text("${n.episodeCode}  ${n.title}", color = TextColor, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Text("OK to play now  ·  Back to stay", color = Muted, fontSize = 12.sp)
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
                Text("Loading…", color = Muted, fontSize = 16.sp, modifier = Modifier.align(Alignment.Center))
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
                    Text(t.title, color = TextColor, fontSize = 28.sp, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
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
