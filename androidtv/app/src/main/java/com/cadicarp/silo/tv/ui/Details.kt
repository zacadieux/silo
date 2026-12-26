package com.cadicarp.silo.tv.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Border
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.cadicarp.silo.tv.App
import com.cadicarp.silo.tv.Nav
import com.cadicarp.silo.tv.Screen
import com.cadicarp.silo.tv.data.ApiError
import com.cadicarp.silo.tv.data.Item
import com.cadicarp.silo.tv.data.ItemsPage
import com.cadicarp.silo.tv.play
import kotlinx.coroutines.launch

@Composable
fun DetailsScreen(nav: Nav, id: Long) {
    var item by remember { mutableStateOf<Item?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableStateOf(0) }
    var similar by remember { mutableStateOf<List<Item>>(emptyList()) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    OnResume {
        try { item = App.api.get<Item>("/api/items/$id"); error = null } catch (e: ApiError) { if (item == null) error = e.message }
    }
    LaunchedEffect(reload) {
        if (reload > 0) runCatching { item = App.api.get<Item>("/api/items/$id") }
    }

    // Loaded after the page itself; servers older than 0.10 don't have it.
    val kind = item?.type
    LaunchedEffect(kind) {
        if (kind == "movie" || kind == "series") runCatching { similar = App.api.get<ItemsPage>("/api/items/$id/similar").items }
    }

    val it = item
    if (it == null) { Message(error ?: "Loading…"); return }

    fun change(method: String, path: String, body: Map<String, Any?>) {
        scope.launch { runCatching { App.api.send(method, path, body) }; reload++ }
    }

    Box(Modifier.fillMaxSize()) {
        val backdropId = if (it.hasBackdrop) it.id else it.ancestors.firstOrNull { a -> a.type == "series" }?.id
        Backdrop(backdropId?.let { b -> App.api.imageUrl(b, 1280, backdrop = true) })
        PageScroll { LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 28.dp)) {
            item { Header(it, nav, onPlay = { fromStart -> playItem(context, it, fromStart) }, onChange = ::change) }
            when (it.type) {
                "series" -> item { SeasonsAndEpisodes(nav, it) }
                "season" -> item { ItemRow("Episodes", it.children, { c -> nav.go(Screen.Details(c.id)) }, wide = true) }
                "artist" -> item { ItemRow("Albums", it.children, { c -> nav.go(Screen.Details(c.id)) }) }
                "album" -> itemsIndexed(it.children, key = { _, t -> t.id }) { i, t -> TrackRow(i, t) { play(context, t, fromStart = true, queue = it.children.drop(i)) } }
                "episode" -> it.next?.let { n -> item { ItemRow("Next episode", listOf(n), { nav.go(Screen.Details(n.id)) }, wide = true) } }
            }
            if (similar.isNotEmpty()) item { ItemRow("More like this", similar, { c -> nav.go(Screen.Details(c.id)) }) }
            item { Spacer(Modifier.height(40.dp)) }
        } }
    }
}

private fun playItem(context: android.content.Context, it: Item, fromStart: Boolean) {
    when (it.type) {
        "movie", "episode" -> play(context, it, fromStart)
        "series" -> it.nextUp?.let { n -> play(context, n, fromStart) }
        "album" -> it.children.firstOrNull()?.let { first -> play(context, first, true, it.children) }
        "track" -> play(context, it, true)
    }
}

@Composable
private fun Header(it: Item, nav: Nav, onPlay: (Boolean) -> Unit, onChange: (String, String, Map<String, Any?>) -> Unit) {
    val firstButton = remember { FocusRequester() }
    val buttons = rememberLazyListState()
    var focusedOnce by rememberSaveable { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().padding(horizontal = 48.dp)) {
        val square = it.type == "album" || it.type == "artist" || it.type == "track"
        val wide = it.type == "episode"
        AsyncImage(
            model = App.api.imageUrl(it.id, 400, version = it.artv),
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = Modifier.width(if (wide) 256.dp else if (square) 170.dp else 150.dp)
                .height(if (wide) 144.dp else if (square) 170.dp else 225.dp).clip(RoundedCornerShape(8.dp)),
        )
        Spacer(Modifier.width(28.dp))
        Column(Modifier.weight(1f)) {
            if (it.type == "episode" && it.seriesTitle != null) {
                Text("${it.seriesTitle}  ·  ${it.episodeCode}", color = Accent, fontSize = 16.sp)
            } else if (it.type == "album" && it.artist != null) {
                Text(it.artist, color = Accent, fontSize = 16.sp)
            }
            Text(it.title, color = TextColor, fontSize = 28.sp, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.height(6.dp))
            val parts = buildList {
                it.year?.let { y -> add(y.toString()) }
                formatLength(it.duration).takeIf { s -> s.isNotEmpty() && it.type != "track" }?.let(::add)
                if (it.type == "series") it.children.size.let { n -> if (n > 0) add(if (n == 1) "1 season" else "$n seasons") }
                if (it.type == "album" || it.type == "season") it.childCount?.let { n -> add(if (it.type == "album") "$n songs" else "$n episodes") }
                it.contentRating?.let(::add)
                it.genres?.let(::add)
                if (it.height != null && it.height >= 2000) add("4K") else if (it.height != null && it.height >= 1000) add("HD")
            }
            if (parts.isNotEmpty()) Text(parts.joinToString("  ·  "), color = Muted, fontSize = 13.sp)
            it.overview?.let { o ->
                Spacer(Modifier.height(12.dp))
                Text(o, color = TextColor.copy(alpha = 0.88f), fontSize = 14.sp, maxLines = 4, overflow = TextOverflow.Ellipsis, modifier = Modifier.width(560.dp))
            }
            Spacer(Modifier.height(20.dp))
            ButtonRow(state = buttons) {
                val first = Modifier.focusRequester(firstButton)
                when (it.type) {
                    "movie", "episode" -> {
                        if (it.resumeAt > 0) {
                            item { SiloButton("▶  Resume from ${formatTime(it.resumeAt)}", { onPlay(false) }, first, primary = true) }
                            item { SiloButton("Play from start", { onPlay(true) }) }
                        } else {
                            item { SiloButton("▶  Play", { onPlay(true) }, first, primary = true) }
                        }
                        item {
                            SiloButton(if (it.played) "Mark unwatched" else "Mark watched", { onChange("POST", "/api/items/${it.id}/played", mapOf("played" to !it.played)) })
                        }
                    }
                    "series" -> {
                        val n = it.nextUp
                        if (n != null) item {
                            SiloButton(if (n.resumeAt > 0) "▶  Resume ${n.episodeCode}" else "▶  Play ${n.episodeCode}", { onPlay(false) }, first, primary = true)
                        }
                        item {
                            SiloButton(if ((it.unplayed ?: 1) == 0) "Mark unwatched" else "Mark watched", { onChange("POST", "/api/items/${it.id}/played", mapOf("played" to ((it.unplayed ?: 1) != 0))) }, if (n == null) first else Modifier)
                        }
                    }
                    "album" -> item { SiloButton("▶  Play album", { onPlay(true) }, first, primary = true) }
                    "track" -> item { SiloButton("▶  Play", { onPlay(true) }, first, primary = true) }
                    "season" -> item {
                        val anyLeft = (it.unplayed ?: 1) != 0
                        SiloButton(if (anyLeft) "Mark watched" else "Mark unwatched", { onChange("POST", "/api/items/${it.id}/played", mapOf("played" to anyLeft)) }, first)
                    }
                }
                if (it.type != "season" && it.type != "track") item {
                    SiloButton(
                        if (it.favorite) "♥  Favorite" else "♡  Favorite",
                        { onChange("PUT", "/api/items/${it.id}/favorite", mapOf("favorite" to !it.favorite)) },
                        if (it.type == "artist") first else Modifier,
                    )
                }
                if (it.type == "episode") it.ancestors.firstOrNull { a -> a.type == "series" }?.let { s ->
                    item { SiloButton("Go to show", { nav.go(Screen.Details(s.id)) }) }
                }
                val library = LibraryCache.libraries.firstOrNull { l -> l.id == it.libraryId }
                if (library != null && (it.type == "movie" || it.type == "series")) {
                    items(it.genres.orEmpty().split(',', ';', '/').map { g -> g.trim() }.filter { g -> g.isNotEmpty() }.distinct().take(3)) { g ->
                        SiloButton("More $g", { nav.go(Screen.LibraryView(library, g)) })
                    }
                }
            }
        }
    }
    // Back from watching part of it: the new Resume button comes first, so go to it.
    val resumable = it.resumeAt > 0
    var wasResumable by rememberSaveable { mutableStateOf(resumable) }
    LaunchedEffect(resumable) {
        if (resumable && !wasResumable) {
            buttons.scrollToItem(0)
            withFrameNanos { }
            runCatching { firstButton.requestFocus() }
        }
        wasResumable = resumable
    }
    LaunchedEffect(it.id) { if (!focusedOnce) { focusedOnce = true; runCatching { firstButton.requestFocus() } } }
    Spacer(Modifier.height(28.dp))
}

/** Season buttons, with the chosen season's episodes underneath. */
@Composable
private fun SeasonsAndEpisodes(nav: Nav, series: Item) {
    val seasons = series.children
    if (seasons.isEmpty()) return
    var chosen by rememberSaveable { mutableStateOf(seasons.firstOrNull { s -> s.index == series.nextUp?.parentIndex }?.id ?: seasons.first().id) }
    var episodes by remember { mutableStateOf<List<Item>>(emptyList()) }
    OnResume { runCatching { episodes = App.api.get<Item>("/api/items/$chosen").children } }
    LaunchedEffect(chosen) { runCatching { episodes = App.api.get<Item>("/api/items/$chosen").children } }
    Column {
        if (seasons.size > 1) {
            RowScroll {
                LazyRow(contentPadding = PaddingValues(horizontal = 48.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.padding(bottom = 14.dp)) {
                    items(seasons, key = { s -> s.id }) { s -> SiloButton(s.title, { chosen = s.id }, primary = s.id == chosen) }
                }
            }
        }
        ItemRow(seasons.firstOrNull { s -> s.id == chosen }?.title ?: "Episodes", episodes, { e -> nav.go(Screen.Details(e.id)) }, wide = true)
    }
}

@Composable
private fun TrackRow(i: Int, t: Item, onClick: () -> Unit) {
    Surface(
        onClick = onClick,
        modifier = Modifier.padding(horizontal = 48.dp, vertical = 3.dp).width(620.dp),
        shape = ClickableSurfaceDefaults.shape(RoundedCornerShape(8.dp)),
        colors = ClickableSurfaceDefaults.colors(containerColor = Panel.copy(alpha = 0.6f), focusedContainerColor = TextColor, contentColor = TextColor, focusedContentColor = Bg),
        border = ClickableSurfaceDefaults.border(focusedBorder = Border(BorderStroke(2.dp, Accent), shape = RoundedCornerShape(8.dp))),
    ) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("${t.index ?: (i + 1)}", fontSize = 15.sp, modifier = Modifier.width(36.dp))
            Text(t.title, fontSize = 16.sp, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(formatTime(t.duration ?: 0.0), fontSize = 14.sp)
        }
    }
}
