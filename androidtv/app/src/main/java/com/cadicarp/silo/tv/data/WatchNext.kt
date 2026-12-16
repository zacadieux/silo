package com.cadicarp.silo.tv.data

import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.util.Log
import androidx.tvprovider.media.tv.TvContractCompat
import androidx.tvprovider.media.tv.WatchNextProgram
import com.cadicarp.silo.tv.App
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/**
 * Puts the titles you're partway through into the Google TV / Android TV home screen's
 * "Continue watching" row (the Watch Next API). Choosing one opens it straight in the player.
 */
object WatchNext {
    private const val TAG = "SiloWatchNext"
    private val lock = Mutex()

    private fun supported(context: Context) =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && context.packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)

    /** Re-reads Continue watching from the server shortly after playback ends, and updates the row. */
    fun refreshSoon(context: Context) {
        App.scope.launch {
            delay(1500) // let the final progress report land first
            runCatching { sync(context, App.api.get<Home>("/api/home").resume) }
        }
    }

    /** Updates the row in the background from a Continue watching list the app already has. */
    fun refreshFrom(context: Context, resume: List<Item>) {
        App.scope.launch { sync(context, resume) }
    }

    /** Makes the row match the server's Continue watching list. Titles the viewer removed from the row stay removed. */
    @SuppressLint("RestrictedApi")
    suspend fun sync(context: Context, resume: List<Item>) = withContext(Dispatchers.IO) {
        if (!supported(context)) return@withContext
        lock.withLock {
            try {
                val resolver = context.contentResolver
                val existing = mutableMapOf<String, WatchNextProgram>()
                resolver.query(TvContractCompat.WatchNextPrograms.CONTENT_URI, WatchNextProgram.PROJECTION, null, null, null)?.use { c ->
                    while (c.moveToNext()) {
                        val p = WatchNextProgram.fromCursor(c)
                        p.internalProviderId?.let { existing[it] = p }
                    }
                }
                val wanted = resume.filter { it.isVideo && (it.duration ?: 0.0) > 0 }.take(10)
                val now = System.currentTimeMillis()
                wanted.forEachIndexed { i, item ->
                    val key = item.id.toString()
                    val old = existing[key]
                    if (old != null && !old.isBrowsable) return@forEachIndexed // removed by the viewer
                    val values = program(item, now - i * 1000L).toContentValues()
                    if (old != null) resolver.update(TvContractCompat.buildWatchNextProgramUri(old.id), values, null, null)
                    else resolver.insert(TvContractCompat.WatchNextPrograms.CONTENT_URI, values)
                }
                val keep = wanted.map { it.id.toString() }.toSet()
                existing.filterKeys { it !in keep }.values.forEach { p ->
                    resolver.delete(TvContractCompat.buildWatchNextProgramUri(p.id), null, null)
                }
            } catch (e: Exception) {
                // Some TVs have no Watch Next provider, or don't let apps write to it.
                Log.w(TAG, "Couldn't update Continue watching: ${e.message}")
            }
        }
    }

    /** Removes all of Silo's titles from the row (after signing out). */
    fun clear(context: Context) {
        if (!supported(context)) return
        App.scope.launch {
            lock.withLock {
                runCatching {
                    val resolver = context.contentResolver
                    val ids = mutableListOf<Long>()
                    resolver.query(TvContractCompat.WatchNextPrograms.CONTENT_URI, arrayOf("_id"), null, null, null)?.use { c ->
                        while (c.moveToNext()) ids += c.getLong(0)
                    }
                    ids.forEach { resolver.delete(TvContractCompat.buildWatchNextProgramUri(it), null, null) }
                }
            }
        }
    }

    @SuppressLint("RestrictedApi")
    private fun program(item: Item, engaged: Long): WatchNextProgram {
        val episode = item.type == "episode"
        val b = WatchNextProgram.Builder()
            .setWatchNextType(TvContractCompat.WatchNextPrograms.WATCH_NEXT_TYPE_CONTINUE)
            .setType(if (episode) TvContractCompat.PreviewProgramColumns.TYPE_TV_EPISODE else TvContractCompat.PreviewProgramColumns.TYPE_MOVIE)
            .setLastEngagementTimeUtcMillis(engaged)
            .setLastPlaybackPositionMillis(((item.position ?: 0.0) * 1000).toInt())
            .setDurationMillis(((item.duration ?: 0.0) * 1000).toInt())
            .setIntentUri(Uri.parse("silo://play/${item.id}"))
            .setInternalProviderId(item.id.toString())
        if (episode) {
            b.setTitle(item.seriesTitle ?: item.title).setEpisodeTitle(item.title)
            item.parentIndex?.let { b.setSeasonNumber(it) }
            item.index?.let { b.setEpisodeNumber(it) }
        } else {
            b.setTitle(item.title)
            item.year?.let { b.setReleaseDate(it.toString()) }
        }
        item.overview?.let { b.setDescription(it) }
        // Wide picture: the episode's own still, or the movie's backdrop (its poster if there is none).
        val wide = episode || item.hasBackdrop
        b.setPosterArtUri(Uri.parse(App.api.imageUrl(item.id, 480, backdrop = !episode && item.hasBackdrop, version = item.artv)))
            .setPosterArtAspectRatio(if (wide) TvContractCompat.PreviewProgramColumns.ASPECT_RATIO_16_9 else TvContractCompat.PreviewProgramColumns.ASPECT_RATIO_2_3)
        return b.build()
    }
}
