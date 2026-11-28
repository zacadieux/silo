package app.silo.tv

import android.content.Context
import android.net.Uri
import androidx.annotation.OptIn
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/** One music player for the whole app, so songs keep playing while you browse. */
object Music {
    private var player: ExoPlayer? = null
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var ticker: Job? = null

    val queue = mutableStateListOf<Item>()
    var index by mutableIntStateOf(-1)
        private set
    var playing by mutableStateOf(false)
        private set
    var position by mutableDoubleStateOf(0.0)
        private set
    var message by mutableStateOf<String?>(null)

    val hasQueue get() = queue.isNotEmpty()
    val current: Item? get() = queue.getOrNull(index)

    @OptIn(UnstableApi::class)
    fun init(context: Context) {
        if (player != null) return
        val p = ExoPlayer.Builder(context)
            .setMediaSourceFactory(DefaultMediaSourceFactory(context).setDataSourceFactory(OkHttpDataSource.Factory(Api.http)))
            .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
            .build()
        p.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) { playing = isPlaying }
            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                val prev = current
                // The song that just finished counts as played.
                if (prev != null && reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) {
                    scope.launch { Api.progress(prev.id, prev.duration, null, null) }
                }
                index = p.currentMediaItemIndex
            }
            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_ENDED) {
                    current?.let { last -> scope.launch { Api.progress(last.id, last.duration, null, null) } }
                }
            }
        })
        player = p
    }

    /** Play an album, an artist (all their songs) or a single song's album starting at that song. */
    fun playAsync(id: Long, startId: Long? = null, shuffle: Boolean = false) {
        scope.launch {
            try {
                var tracks = Api.tracks(id)
                if (tracks.isEmpty()) { message = "Nothing to play"; return@launch }
                if (shuffle) tracks = tracks.shuffled()
                play(tracks, tracks.indexOfFirst { it.id == startId }.coerceAtLeast(0))
                if (Nav.top !is Route.NowPlaying) Nav.push(Route.NowPlaying())
            } catch (e: Exception) { message = e.message }
        }
    }

    private fun play(tracks: List<Item>, start: Int) {
        val p = player ?: return
        queue.clear()
        queue.addAll(tracks)
        val items = tracks.map { t ->
            val direct = t.audioCodec != null && t.audioCodec.lowercase() in DeviceInfo.directAudio
            val path = if (direct) "stream" else "transcode"
            MediaItem.Builder()
                .setUri(Uri.parse("${Session.server}/api/items/${t.id}/$path?api_key=${Session.token}"))
                .setMediaId(t.id.toString())
                .setMediaMetadata(MediaMetadata.Builder().setTitle(t.title).setArtist(t.artist).setAlbumTitle(t.album).build())
                .build()
        }
        p.setMediaItems(items, start, 0L)
        p.prepare()
        p.play()
        index = start
        ticker?.cancel()
        ticker = scope.launch {
            while (isActive) {
                position = (player?.currentPosition ?: 0L) / 1000.0
                delay(500)
            }
        }
    }

    fun toggle() { player?.let { if (it.isPlaying) it.pause() else it.play() } }
    fun next() { player?.let { if (it.hasNextMediaItem()) it.seekToNextMediaItem() } }
    fun previous() { player?.let { if (it.currentPosition > 4000 || !it.hasPreviousMediaItem()) it.seekTo(0) else it.seekToPreviousMediaItem() } }
    fun jumpTo(i: Int) { player?.let { it.seekTo(i, 0L); it.play() } }
    fun seekBy(seconds: Int) { player?.let { it.seekTo((it.currentPosition + seconds * 1000L).coerceAtLeast(0L)) } }

    fun stop() {
        ticker?.cancel()
        player?.stop()
        player?.clearMediaItems()
        queue.clear()
        index = -1
        playing = false
    }
}
