@file:OptIn(ExperimentalTvMaterial3Api::class)

package app.silo.tv

import android.net.Uri
import android.view.ViewGroup
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn as AndroidOptIn
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import androidx.tv.material3.Border
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.ListItem
import androidx.tv.material3.ListItemDefaults
import androidx.tv.material3.Text
import coil.compose.AsyncImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import kotlin.random.Random

/** What /playback answered: where to load the video from and how. */
private class Playback(o: JSONObject) {
    val method = o.optString("method")
    val url = o.optString("url")
    val offset = o.optDouble("offset", 0.0)
    val sig = o.optString("sig")
}

private class MenuEntry(val label: String, val action: String = "", val value: Any? = null, val checked: Boolean = false)

@AndroidOptIn(UnstableApi::class)
@Composable
fun PlayerScreen(route: Route.Player) {
    val context = LocalContext.current
    val lifecycle = androidx.compose.ui.platform.LocalLifecycleOwner.current.lifecycle
    val scope = rememberCoroutineScope()
    val player = remember {
        ExoPlayer.Builder(context)
            .setMediaSourceFactory(DefaultMediaSourceFactory(context).setDataSourceFactory(OkHttpDataSource.Factory(Api.http)))
            .setSeekForwardIncrementMs(30_000)
            .setSeekBackIncrementMs(10_000)
            .build()
    }

    var item by remember { mutableStateOf<Item?>(null) }
    var pb by remember { mutableStateOf<Playback?>(null) }
    var chapters by remember { mutableStateOf<List<Chapter>>(emptyList()) }
    var audioIndex by remember { mutableIntStateOf(0) }
    var sub by remember { mutableStateOf<SubtitleTrack?>(null) }
    var session by remember { mutableStateOf(newSession()) }
    var error by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(true) }
    var playing by remember { mutableStateOf(false) }
    var position by remember { mutableDoubleStateOf(0.0) }
    var controls by remember { mutableStateOf(true) }
    var controlsAt by remember { mutableStateOf(System.currentTimeMillis()) }
    var menu by remember { mutableStateOf(false) }
    var upNext by remember { mutableStateOf<Item?>(null) }
    var countdown by remember { mutableIntStateOf(10) }
    var triedHls by remember { mutableStateOf(false) }
    var startAt by remember { mutableDoubleStateOf(route.start) }
    var tracksApplied by remember { mutableStateOf(false) }
    val rootFocus = remember { FocusRequester() }

    val pos: () -> Double = { (pb?.offset ?: 0.0) + player.currentPosition / 1000.0 }

    fun showControls() { controls = true; controlsAt = System.currentTimeMillis() }

    fun report(state: String) {
        val it = item ?: return
        val p = pb ?: return
        val at = pos()
        if (state == "stopped" && at < 1) return
        appScope.launch { Api.progress(it.id, at, state, p.method) }
    }

    fun stopServerJob() {
        if (pb?.method == "hls") {
            val s = session
            appScope.launch { try { Api.post("/api/hls/stop", JSONObject().put("s", s)) } catch (_: Exception) { } }
        }
    }

    /** Point the player at the right subtitle (and, for files played as they are, the right audio track). */
    fun applyTracks(tracks: Tracks) {
        val it = item ?: return
        val b = player.trackSelectionParameters.buildUpon().clearOverridesOfType(C.TRACK_TYPE_TEXT)
        val s = sub
        var ready = true
        if (s == null || s.kind == "burn") {
            b.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
        } else {
            val want = "silo-${s.kind}-${s.index}"
            val g = tracks.groups.firstOrNull { g ->
                g.type == C.TRACK_TYPE_TEXT && (0 until g.length).any { i -> g.getTrackFormat(i).id?.endsWith(want) == true }
            }
            b.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
            if (g != null) b.setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, 0)) else ready = false
        }
        if (pb?.method == "direct" && it.audioTracks.size > 1) {
            val audios = tracks.groups.filter { g -> g.type == C.TRACK_TYPE_AUDIO }
            val g = audios.getOrNull(audioIndex)
            b.clearOverridesOfType(C.TRACK_TYPE_AUDIO)
            if (g != null) b.setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, 0)) else ready = false
        }
        player.trackSelectionParameters = b.build()
        if (ready) tracksApplied = true
    }

    fun load(p: Playback) {
        val it = item ?: return
        val subs = it.subtitles.filter { s -> s.kind != "burn" }.map { s ->
            MediaItem.SubtitleConfiguration.Builder(Uri.parse(Api.url("/api/items/${it.id}/subtitles/${s.kind}/${s.index}.vtt?${p.sig}")))
                .setMimeType(MimeTypes.TEXT_VTT)
                .setLanguage(s.language)
                .setLabel(s.label())
                .setId("silo-${s.kind}-${s.index}")
                .build()
        }
        val mi = MediaItem.Builder()
            .setUri(Uri.parse(Api.url(p.url)))
            .setMimeType(if (p.method == "hls") MimeTypes.APPLICATION_M3U8 else null)
            .setSubtitleConfigurations(subs)
            .build()
        tracksApplied = false
        val seekTo = ((startAt - p.offset).coerceAtLeast(0.0) * 1000).toLong()
        player.setMediaItem(mi, seekTo)
        player.prepare()
        player.playWhenReady = true
    }

    fun requestPlayback(mode: String) {
        val it = item ?: return
        loading = true
        var q = "${DeviceInfo.caps}&s=$session&audio=$audioIndex&mode=$mode"
        val s = sub
        if (s != null && s.kind == "burn") q += "&burn=${s.index}"
        scope.launch {
            try {
                val p = Playback(Api.get("/api/items/${it.id}/playback?$q"))
                pb = p
                load(p)
            } catch (e: Exception) { error = e.message; loading = false }
        }
    }

    /** Ask the server for a new stream from here (another audio track, or picture subtitles). */
    fun restartHere() {
        startAt = pos()
        report("stopped")
        player.stop()
        stopServerJob()
        session = newSession()
        triedHls = false
        requestPlayback("auto")
    }

    fun leave() {
        report("stopped")
        player.stop()
        stopServerJob()
        Nav.pop()
    }

    fun playNext(n: Item) {
        upNext = null
        report("stopped")
        player.stop()
        stopServerJob()
        Nav.swap(Route.Player(n.id, 0.0))
    }

    // Load the item, pick tracks from the profile's preferences, then ask how to play it.
    LaunchedEffect(Unit) {
        Music.stop()
        try {
            val it = Api.item(route.id)
            item = it
            if (startAt < 0) startAt = if (it.position > 30 && !it.played) it.position else 0.0
            val (a, s) = pickTracks(it, Session.me)
            audioIndex = a
            sub = s
            requestPlayback("auto")
        } catch (e: Exception) { error = e.message; loading = false }
    }
    LaunchedEffect(Unit) { chapters = Api.chapters(route.id) }

    DisposableEffect(Unit) {
        val listener = object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                playing = isPlaying
                if (isPlaying) { loading = false; report("playing") } else if (player.playbackState == Player.STATE_READY) report("paused")
            }
            override fun onTracksChanged(tracks: Tracks) { if (!tracksApplied) applyTracks(tracks) }
            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_READY) loading = false
                if (state == Player.STATE_ENDED) {
                    val it = item ?: return
                    val p = pb
                    appScope.launch { Api.progress(it.id, it.duration, "stopped", p?.method) }
                    stopServerJob()
                    val n = it.next
                    if (n != null) { countdown = 10; upNext = n } else Nav.pop()
                }
            }
            override fun onPlayerError(e: PlaybackException) {
                val p = pb
                if (p != null && p.method == "direct" && !triedHls) {
                    // The file looked playable but this box refused it: let the server convert it.
                    triedHls = true
                    startAt = pos()
                    requestPlayback("hls")
                } else {
                    loading = false
                    error = "This video can't be played. (${e.errorCodeName})"
                }
            }
        }
        player.addListener(listener)
        // Pressing Home stops the video instead of letting it play on in the background.
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP && player.isPlaying) { player.pause(); report("paused") }
        }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            player.removeListener(listener)
            player.release()
        }
    }

    // Progress every 10 s, the clock for the overlay, and hiding the controls after a few seconds.
    LaunchedEffect(Unit) {
        var tick = 0
        while (true) {
            delay(500)
            position = pos()
            if (++tick % 20 == 0 && player.isPlaying) report("playing")
            if (controls && playing && !menu && System.currentTimeMillis() - controlsAt > 5000) controls = false
        }
    }
    LaunchedEffect(upNext) {
        val n = upNext ?: return@LaunchedEffect
        while (countdown > 0) { delay(1000); countdown-- }
        playNext(n)
    }
    LaunchedEffect(menu, upNext, error) {
        if (!menu && upNext == null && error == null) { delay(30); try { rootFocus.requestFocus() } catch (_: Exception) { } }
    }

    val skip = chapters.lastOrNull { c -> c.skip != null && position >= c.start && position < c.end - 2 }

    BackHandler {
        when {
            menu -> menu = false
            upNext != null -> { upNext = null; Nav.pop() }
            controls && playing -> controls = false
            else -> leave()
        }
    }

    Box(
        Modifier
            .fillMaxSize()
            .background(Color.Black)
            .focusRequester(rootFocus)
            .onPreviewKeyEvent { e ->
                if (menu || upNext != null || error != null) return@onPreviewKeyEvent false
                if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                when (e.key) {
                    Key.DirectionCenter, Key.Enter, Key.NumPadEnter -> {
                        if (skip != null && !controls) player.seekTo(((skip.end - (pb?.offset ?: 0.0)) * 1000).toLong())
                        else { if (player.isPlaying) player.pause() else player.play(); showControls() }
                        true
                    }
                    Key.MediaPlayPause -> { if (player.isPlaying) player.pause() else player.play(); showControls(); true }
                    Key.MediaPlay -> { player.play(); showControls(); true }
                    Key.MediaPause -> { player.pause(); showControls(); true }
                    Key.DirectionLeft, Key.MediaRewind -> { player.seekBack(); showControls(); true }
                    Key.DirectionRight, Key.MediaFastForward -> { player.seekForward(); showControls(); true }
                    Key.DirectionUp -> {
                        if (skip != null) player.seekTo(((skip.end - (pb?.offset ?: 0.0)) * 1000).toLong())
                        showControls(); true
                    }
                    Key.DirectionDown, Key.Menu -> { menu = true; showControls(); true }
                    Key.MediaNext -> { item?.next?.let { n -> playNext(n) }; true }
                    else -> false
                }
            }
            .focusable(),
    ) {
        val exo = player
        AndroidView(
            factory = { ctx ->
                PlayerView(ctx).apply {
                    layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                    useController = false
                    resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                    keepScreenOn = true
                    isFocusable = false
                    setShutterBackgroundColor(android.graphics.Color.BLACK)
                    setPlayer(exo)
                }
            },
            modifier = Modifier.fillMaxSize(),
        )

        val it = item
        if (loading && error == null) {
            Box(Modifier.align(Alignment.Center).clip(RoundedCornerShape(12.dp)).background(Color(0xAA000000)).padding(24.dp)) {
                Text(if (pb == null) "Loading…" else "Buffering…", fontSize = 20.sp)
            }
        }

        if (controls && it != null && upNext == null) {
            Box(Modifier.fillMaxWidth().height(160.dp).align(Alignment.TopCenter).background(Brush.verticalGradient(listOf(Color(0xCC000000), Color.Transparent))))
            Column(Modifier.align(Alignment.TopStart).padding(48.dp)) {
                if (it.type == "episode") Text("${it.seriesTitle ?: ""}  ${it.epCode()}", color = Amber, fontSize = 18.sp)
                Text(it.title, fontSize = 28.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Box(Modifier.fillMaxWidth().height(200.dp).align(Alignment.BottomCenter).background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xDD000000)))))
            Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(horizontal = 48.dp, vertical = 36.dp)) {
                val dur = if (it.duration > 0) it.duration else (player.duration / 1000.0).coerceAtLeast(1.0)
                val frac = (position / dur).toFloat().coerceIn(0f, 1f)
                Box(Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp)).background(Color(0x66FFFFFF))) {
                    Box(Modifier.fillMaxWidth(frac).height(6.dp).background(Amber))
                }
                Spacer(Modifier.height(10.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text((if (playing) "▶  " else "❚❚  ") + fmtTime(position), fontSize = 16.sp)
                    Text("◀ 10 s   ▶ 30 s   OK pause   ▼ audio & subtitles", color = Color(0xFFB0B4BA), fontSize = 14.sp)
                    Text("-" + fmtTime(dur - position), fontSize = 16.sp)
                }
            }
        }

        if (skip != null && upNext == null) {
            Box(
                Modifier.align(Alignment.BottomEnd).padding(end = 48.dp, bottom = if (controls) 140.dp else 60.dp)
                    .clip(RoundedCornerShape(8.dp)).background(Color.White).padding(horizontal = 22.dp, vertical = 12.dp),
            ) {
                Text(
                    (if (skip.skip == "recap") "Skip recap" else "Skip intro") + if (controls) "  (▲)" else "  (OK)",
                    color = Color(0xFF1B1D22), fontSize = 18.sp, fontWeight = FontWeight.Bold,
                )
            }
        }

        if (menu && it != null) TrackMenu(it, audioIndex, sub, pb?.method, onClose = { menu = false }) { e ->
            menu = false
            if (e.action == "sub") {
                val wasBurn = sub?.kind == "burn"
                sub = e.value as SubtitleTrack?
                val isBurn = sub?.kind == "burn"
                if (wasBurn || isBurn) restartHere() else applyTracks(player.currentTracks)
            } else if (e.action == "audio") {
                audioIndex = e.value as Int
                if (pb?.method == "direct") applyTracks(player.currentTracks) else restartHere()
            }
        }

        val n = upNext
        if (n != null) UpNext(n, countdown, onPlay = { playNext(n) }, onBack = { upNext = null; Nav.pop() })

        val err = error
        if (err != null) {
            Box(Modifier.fillMaxSize().background(Color(0xE6000000))) {
                ErrorBox(err) { TvButton("Back", primary = true) { leave() } }
            }
        }
    }
}

private fun newSession() = "atv" + Random.nextLong(1, Long.MAX_VALUE).toString(36)

@Composable
private fun TrackMenu(item: Item, audioIndex: Int, sub: SubtitleTrack?, method: String?, onClose: () -> Unit, onPick: (MenuEntry) -> Unit) {
    val entries = buildList {
        add(MenuEntry("Subtitles"))
        add(MenuEntry("Off", "sub", null, sub == null))
        for (s in item.subtitles) add(MenuEntry(s.label() + if (s.kind == "burn") "  [image]" else "", "sub", s, sub?.key == s.key))
        if (item.audioTracks.size > 1) {
            add(MenuEntry("Audio"))
            item.audioTracks.forEachIndexed { i, a -> add(MenuEntry(a.label(), "audio", i, i == audioIndex)) }
        }
        add(MenuEntry(if (method == "hls") "Converted by the server (HLS)" else if (method == "direct") "Direct play" else (method ?: "")))
    }
    val firstChecked = entries.indexOfFirst { it.checked }.coerceAtLeast(1)
    val fr = remember { FocusRequester() }
    LaunchedEffect(Unit) { delay(30); try { fr.requestFocus() } catch (_: Exception) { } }
    Box(Modifier.fillMaxSize().onPreviewKeyEvent { e ->
        if (e.type == KeyEventType.KeyDown && (e.key == Key.Menu || e.key == Key.DirectionLeft)) { onClose(); true } else false
    }) {
        Column(
            Modifier.align(Alignment.CenterEnd).fillMaxHeight().width(460.dp).background(Color(0xF01B1D22)).padding(vertical = 32.dp, horizontal = 20.dp),
        ) {
            LazyColumn(verticalArrangement = Arrangement.spacedBy(2.dp), contentPadding = PaddingValues(bottom = 24.dp)) {
                itemsIndexed(entries) { i, e ->
                    if (e.action.isEmpty()) {
                        Text(e.label, fontSize = if (i == entries.lastIndex) 14.sp else 18.sp, fontWeight = if (i == entries.lastIndex) FontWeight.Normal else FontWeight.Bold,
                            color = if (i == entries.lastIndex) Muted else Amber, modifier = Modifier.padding(start = 12.dp, top = 14.dp, bottom = 6.dp))
                    } else {
                        ListItem(
                            selected = e.checked,
                            onClick = { onPick(e) },
                            modifier = if (i == firstChecked) Modifier.focusRequester(fr) else Modifier,
                            colors = ListItemDefaults.colors(containerColor = Color.Transparent, focusedContainerColor = Color(0xFF3A3D44), focusedContentColor = Color.White, selectedContainerColor = Color.Transparent),
                            scale = ListItemDefaults.scale(focusedScale = 1.0f),
                            leadingContent = { Text(if (e.checked) "✓" else "", color = Amber, modifier = Modifier.width(24.dp)) },
                            headlineContent = { Text(e.label, maxLines = 2, overflow = TextOverflow.Ellipsis) },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun UpNext(n: Item, countdown: Int, onPlay: () -> Unit, onBack: () -> Unit) {
    val fr = remember { FocusRequester() }
    LaunchedEffect(Unit) { delay(30); try { fr.requestFocus() } catch (_: Exception) { } }
    Box(Modifier.fillMaxSize().background(Color(0xE6000000))) {
        Row(Modifier.align(Alignment.Center).padding(48.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.width(480.dp).aspectRatio(16f / 9f).clip(RoundedCornerShape(10.dp)).background(Panel)) {
                AsyncImage(model = n.poster(600), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
            }
            Spacer(Modifier.width(40.dp))
            Column {
                Text("Up next", color = Amber, fontSize = 20.sp)
                Text("${n.epCode()}  ${n.title}", fontSize = 30.sp, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.width(560.dp))
                Spacer(Modifier.height(8.dp))
                Text("Starts in $countdown seconds", color = Muted, fontSize = 18.sp)
                Spacer(Modifier.height(24.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    TvButton("▶  Play now", Modifier.focusRequester(fr), primary = true) { onPlay() }
                    TvButton("Back") { onBack() }
                }
            }
        }
    }
}

