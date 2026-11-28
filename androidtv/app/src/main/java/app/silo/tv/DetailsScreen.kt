@file:OptIn(ExperimentalTvMaterial3Api::class)

package app.silo.tv

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Border
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.ListItem
import androidx.tv.material3.ListItemDefaults
import androidx.tv.material3.Text
import coil.compose.AsyncImage
import kotlinx.coroutines.launch

@Composable
fun DetailsScreen(route: Route.Details) {
    var item by remember { mutableStateOf<Item?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(attempt) {
        try { item = Api.item(route.id); error = null } catch (e: Exception) { error = e.message }
    }
    val it = item
    if (it == null) {
        if (error != null) ErrorBox(error ?: "", onRetry = { attempt++ }) else Loading()
        return
    }
    fun reload() { attempt++ }

    Box(Modifier.fillMaxSize()) {
        Backdrop(it)
        LazyColumn(
            state = route.list("details"),
            contentPadding = PaddingValues(top = 48.dp, bottom = 48.dp),
            verticalArrangement = Arrangement.spacedBy(24.dp),
        ) {
            item(key = "head") { Header(route, it, scope, ::reload) }
            when (it.type) {
                "series" -> item(key = "seasons") { Seasons(route, it) }
                "season" -> item(key = "eps") { EpisodeList(route, it.children, autoFocus = false) }
                "artist" -> {
                    val albums = it.children
                    if (albums.isNotEmpty()) item(key = "albums") { ItemRow(route, "Albums", albums, "albums") }
                }
                "album" -> item(key = "tracks") { TrackList(route, it) }
            }
        }
    }
}

@Composable
private fun Header(route: Route, it: Item, scope: kotlinx.coroutines.CoroutineScope, reload: () -> Unit) {
    val square = it.type == "album" || it.type == "artist"
    Row(Modifier.padding(horizontal = 48.dp)) {
        if (it.type != "episode") {
            AsyncImage(
                model = it.poster(400), contentDescription = null, contentScale = ContentScale.Crop,
                modifier = Modifier.width(if (square) 260.dp else 220.dp).aspectRatio(if (square) 1f else 2f / 3f).clip(RoundedCornerShape(10.dp)).background(Panel),
            )
            Spacer(Modifier.width(40.dp))
        }
        Column(Modifier.weight(1f)) {
            if (it.type == "episode" && it.seriesTitle != null) Text(it.seriesTitle, fontSize = 22.sp, color = Amber)
            if (it.type == "season") {
                val series = it.json.optJSONArray("ancestors")?.optJSONObject(0)?.optString("title")
                if (!series.isNullOrEmpty()) Text(series, fontSize = 22.sp, color = Amber)
            }
            Text(
                if (it.type == "episode") "${it.epCode()}  ${it.title}" else it.title,
                fontSize = 40.sp, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
            val meta = listOfNotNull(
                it.year?.toString(),
                if (it.duration > 0 && it.isVideo) fmtLength(it.duration) else null,
                it.contentRating,
                it.rating?.let { r -> "★ %.1f".format(r) },
                it.artist?.takeIf { _ -> it.type == "album" },
                if (it.type == "series" && it.childCount != null) "${it.childCount} episodes" else null,
                if (it.isVideo && it.height != null) when { it.height >= 2000 -> "4K"; it.height >= 1000 -> "HD 1080"; it.height >= 700 -> "HD 720"; else -> "SD" } else null,
            ).joinToString("   ·   ")
            Spacer(Modifier.height(6.dp))
            Text(meta, color = Color(0xFFD0D3D8), fontSize = 17.sp)
            if (!it.genres.isNullOrBlank()) Text(it.genres.replace(",", " · "), color = Muted, fontSize = 15.sp)
            Spacer(Modifier.height(14.dp))
            if (!it.overview.isNullOrBlank()) {
                Text(it.overview, fontSize = 17.sp, color = Color(0xFFE0E2E6), maxLines = 5, overflow = TextOverflow.Ellipsis, modifier = Modifier.width(1000.dp))
                Spacer(Modifier.height(18.dp))
            }
            Actions(route, it, scope, reload)
        }
    }
}

@Composable
private fun Actions(route: Route, it: Item, scope: kotlinx.coroutines.CoroutineScope, reload: () -> Unit) {
    var favorite by remember(it.id) { mutableStateOf(it.favorite) }
    Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        when (it.type) {
            "movie", "episode" -> {
                val resume = it.position > 30 && !it.played
                if (resume) {
                    TvButton("▶  Resume from ${fmtTime(it.position)}", Modifier.remembered(route, "play", true), primary = true) { Nav.push(Route.Player(it.id, it.position)) }
                    TvButton("Play from start", Modifier.remembered(route, "restart")) { Nav.push(Route.Player(it.id, 0.0)) }
                } else {
                    TvButton("▶  Play", Modifier.remembered(route, "play", true), primary = true) { Nav.push(Route.Player(it.id, 0.0)) }
                }
            }
            "series" -> {
                val up = it.nextUp
                if (up != null) {
                    val label = if (up.position > 30) "▶  Resume ${up.epCode()}" else "▶  Play ${up.epCode()}"
                    TvButton(label, Modifier.remembered(route, "play", true), primary = true) { Nav.push(Route.Player(up.id, -1.0)) }
                }
            }
            "season" -> {
                val first = it.children.firstOrNull { c -> !c.played } ?: it.children.firstOrNull()
                if (first != null) TvButton("▶  Play ${first.epCode()}", Modifier.remembered(route, "play", true), primary = true) { Nav.push(Route.Player(first.id, -1.0)) }
            }
            "album", "artist" -> {
                TvButton("▶  Play", Modifier.remembered(route, "play", true), primary = true) { Music.playAsync(it.id) }
                TvButton("Shuffle", Modifier.remembered(route, "shuffle")) { Music.playAsync(it.id, shuffle = true) }
            }
        }
        if (it.type != "track") {
            TvButton(if (favorite) "♥  Favorite" else "♡  Favorite", Modifier.remembered(route, "fav")) {
                val on = !favorite
                favorite = on
                scope.launch { try { Api.setFavorite(it.id, on) } catch (_: Exception) { favorite = !on } }
            }
        }
        if (it.type != "album" && it.type != "artist") {
            val watched = if (it.isPlayable) it.played else (it.unplayed ?: 1) == 0
            TvButton(if (watched) "Mark unwatched" else "Mark watched", Modifier.remembered(route, "watched")) {
                scope.launch { try { Api.setPlayed(it.id, !watched); reload() } catch (_: Exception) { } }
            }
        }
        if (it.type == "episode") {
            val seriesId = it.json.optJSONArray("ancestors")?.optJSONObject(0)?.optLong("id")
            if (seriesId != null && seriesId > 0) TvButton("Go to show", Modifier.remembered(route, "show")) { Nav.push(Route.Details(seriesId)) }
        }
    }
}

@Composable
private fun Seasons(route: Route, series: Item) {
    val seasons = series.children
    if (seasons.isEmpty()) return
    val initial = remember(series.id) {
        val upSeason = series.nextUp?.parentId
        seasons.indexOfFirst { it.id == upSeason }.coerceAtLeast(0)
    }
    var selected by remember(series.id) { mutableIntStateOf(initial) }
    var season by remember { mutableStateOf<Item?>(null) }
    LaunchedEffect(selected) {
        season = null
        season = try { Api.item(seasons[selected].id) } catch (_: Exception) { null }
    }
    Column {
        LazyRow(contentPadding = PaddingValues(horizontal = 48.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            itemsIndexed(seasons, key = { _, s -> s.id }) { i, s ->
                val unplayed = s.unplayed ?: 0
                TvButton(
                    (if (i == selected) "• " else "") + s.title + if (unplayed > 0) "  ($unplayed)" else "",
                    Modifier.remembered(route, "season:${s.id}"),
                ) { selected = i }
            }
        }
        Spacer(Modifier.height(16.dp))
        val s = season
        if (s == null) Text("Loading episodes…", color = Muted, modifier = Modifier.padding(horizontal = 48.dp))
        else EpisodeList(route, s.children, autoFocus = false)
    }
}

@Composable
fun EpisodeList(route: Route, episodes: List<Item>, autoFocus: Boolean) {
    Column(Modifier.padding(horizontal = 40.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        episodes.forEachIndexed { i, ep ->
            ListItem(
                selected = false,
                onClick = { Nav.push(Route.Player(ep.id, -1.0)) },
                modifier = Modifier.fillMaxWidth().remembered(route, "ep:${ep.id}", autoFocus && i == 0),
                colors = ListItemDefaults.colors(containerColor = Color(0x661B1D22), focusedContainerColor = Color(0xFF2E3138), focusedContentColor = Color.White),
                border = ListItemDefaults.border(focusedBorder = Border(BorderStroke(2.dp, Amber))),
                scale = ListItemDefaults.scale(focusedScale = 1.01f),
                leadingContent = {
                    Box(Modifier.width(220.dp).aspectRatio(16f / 9f).clip(RoundedCornerShape(6.dp)).background(Panel)) {
                        AsyncImage(model = ep.poster(400), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                        if (ep.progress > 0f && !ep.played) {
                            Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(4.dp).background(Color(0x99000000))) {
                                Box(Modifier.fillMaxWidth(ep.progress).height(4.dp).background(Amber))
                            }
                        }
                        if (ep.played) Badge("✓", Modifier.align(Alignment.TopEnd))
                    }
                },
                headlineContent = {
                    Text("${ep.index ?: ""}.  ${ep.title}", fontSize = 19.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                },
                supportingContent = {
                    Column {
                        val sub = listOfNotNull(if (ep.duration > 0) fmtLength(ep.duration) else null, if (ep.position > 30 && !ep.played) "${fmtTime(ep.duration - ep.position)} left" else null).joinToString("  ·  ")
                        if (sub.isNotEmpty()) Text(sub, fontSize = 14.sp, color = Muted)
                        val ov = ep.overview
                        if (!ov.isNullOrBlank()) Text(ov, fontSize = 14.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, color = Color(0xFFC8CCD2))
                    }
                },
            )
        }
    }
}

@Composable
private fun TrackList(route: Route, album: Item) {
    val tracks = album.children
    Column(Modifier.padding(horizontal = 40.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        tracks.forEach { t ->
            val playing = Music.current?.id == t.id
            ListItem(
                selected = playing,
                onClick = { Music.playAsync(album.id, startId = t.id) },
                modifier = Modifier.fillMaxWidth().remembered(route, "t:${t.id}"),
                colors = ListItemDefaults.colors(containerColor = Color(0x661B1D22), focusedContainerColor = Color(0xFF2E3138), focusedContentColor = Color.White, selectedContainerColor = Color(0x33F2A93B)),
                scale = ListItemDefaults.scale(focusedScale = 1.0f),
                leadingContent = { Text(if (playing) "♪" else "${t.index ?: ""}", fontSize = 16.sp, color = Muted, modifier = Modifier.width(36.dp)) },
                headlineContent = { Text(t.title, fontSize = 17.sp, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                supportingContent = { if (t.artist != null && t.artist != album.artist) Text(t.artist, fontSize = 13.sp, color = Muted) },
                trailingContent = { Text(fmtTime(t.duration), fontSize = 15.sp, color = Muted) },
            )
        }
    }
}
