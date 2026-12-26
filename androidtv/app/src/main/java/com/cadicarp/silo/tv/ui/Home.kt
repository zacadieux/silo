package com.cadicarp.silo.tv.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.tv.material3.Text
import com.cadicarp.silo.tv.App
import com.cadicarp.silo.tv.Nav
import com.cadicarp.silo.tv.Screen
import com.cadicarp.silo.tv.data.ApiError
import com.cadicarp.silo.tv.data.Home
import com.cadicarp.silo.tv.data.Item
import com.cadicarp.silo.tv.data.Library
import com.cadicarp.silo.tv.data.Updater
import com.cadicarp.silo.tv.data.WatchNext
import com.cadicarp.silo.tv.play

/** What happens when a card is chosen: playable things open their details page too, so there's always a Play / Resume choice. */
fun open(nav: Nav, item: Item) {
    if (item.type == "track" && item.parentId != null) nav.go(Screen.Details(item.parentId)) else nav.go(Screen.Details(item.id))
}

/** Reloads whenever the screen comes back into view (e.g. after playing something), so progress stays current. */
@Composable
fun OnResume(block: suspend () -> Unit) {
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(owner) { owner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { App.reported(); block() } }
}

@Composable
fun NavBar(nav: Nav, libraries: List<Library>, current: String, firstFocus: FocusRequester? = null) {
    TopRow {
        Text("Silo", color = Accent, fontSize = 22.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(end = 16.dp))
        ButtonRow(Modifier.weight(1f), spacing = 10.dp) {
            item {
                SiloButton("Home", { if (current != "home") nav.reset(Screen.Home) }, if (firstFocus != null) Modifier.focusRequester(firstFocus) else Modifier, primary = current == "home")
            }
            items(libraries, key = { it.id }) { lib ->
                SiloButton(lib.name, { nav.go(Screen.LibraryView(lib)) }, primary = current == "lib${lib.id}")
            }
            item { SiloButton("Search", { nav.go(Screen.Search) }, primary = current == "search") }
            item { SiloButton("Settings", { nav.go(Screen.Settings) }, primary = current == "settings") }
            if (Updater.available != null && current != "settings") item { SiloButton("⬆  Update", { nav.go(Screen.Settings) }) }
        }
    }
}

object LibraryCache {
    var libraries by mutableStateOf<List<Library>>(emptyList())
    suspend fun load() { runCatching { libraries = App.api.get<List<Library>>("/api/libraries") } }
}

@Composable
fun HomeScreen(nav: Nav) {
    var home by remember { mutableStateOf<Home?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    val context = LocalContext.current
    val list = rememberLazyListState()
    val navFocus = remember { FocusRequester() }
    val heroFocus = remember { FocusRequester() }
    var focusedOnce by rememberSaveable { mutableStateOf(false) }

    OnResume {
        Updater.check()
        try {
            LibraryCache.load()
            val h = App.api.get<Home>("/api/home")
            home = h
            error = null
            WatchNext.refreshFrom(context.applicationContext, h.resume)
        } catch (e: ApiError) {
            if (home == null) error = e.message
        }
    }

    val h = home
    val hero = h?.spotlight?.firstOrNull()
    Box(Modifier.fillMaxSize()) {
        Backdrop(hero?.takeIf { it.hasBackdrop }?.let { App.api.imageUrl(it.id, 1280, backdrop = true, version = it.artv) })
        if (h == null) {
            Column {
                NavBar(nav, LibraryCache.libraries, "home", navFocus)
                Message(error ?: "Loading…")
            }
        } else {
            LaunchedEffect(Unit) {
                if (!focusedOnce) {
                    focusedOnce = true
                    // Start on the featured title's first button, or the menu when there's nothing featured.
                    if (hero == null || runCatching { heroFocus.requestFocus() }.isFailure) runCatching { navFocus.requestFocus() }
                }
            }
            PageScroll { LazyColumn(state = list, modifier = Modifier.fillMaxSize()) {
                item { NavBar(nav, LibraryCache.libraries, "home", navFocus) }
                if (hero != null) item { Hero(hero, heroFocus, onPlay = { play(context, hero) }, onMore = { open(nav, hero) }) }
                item { ItemRow("Continue watching", h.resume, { open(nav, it) }, wide = true, timeLeft = true) }
                item { ItemRow("Next up", h.nextUp, { open(nav, it) }, wide = true) }
                item { ItemRow("Favorites", h.favorites, { open(nav, it) }) }
                items(h.latest, key = { "latest${it.id}" }) { row -> ItemRow("Latest in ${row.name}", row.items, { open(nav, it) }) }
                if (h.spotlight.size > 1) item { ItemRow("Picks for you", h.spotlight, { open(nav, it) }) }
                if (h.resume.isEmpty() && h.latest.all { it.items.isEmpty() }) item {
                    Text("Nothing here yet. Add a library on the server's Dashboard, then it shows up here.", color = Muted, fontSize = 16.sp, modifier = Modifier.padding(48.dp))
                }
                item { Spacer(Modifier.height(40.dp)) }
            } }
        }
    }
}

@Composable
private fun Hero(item: Item, focus: FocusRequester, onPlay: () -> Unit, onMore: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(start = 48.dp, top = 18.dp, bottom = 24.dp, end = 48.dp)) {
        Text(item.title, color = TextColor, fontSize = 30.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Spacer(Modifier.height(6.dp))
        val meta = listOfNotNull(item.year?.toString(), formatLength(item.duration).ifEmpty { null }, item.contentRating, item.genres).joinToString("  ·  ")
        if (meta.isNotEmpty()) Text(meta, color = Muted, fontSize = 13.sp)
        item.overview?.let {
            Spacer(Modifier.height(10.dp))
            Text(it, color = TextColor.copy(alpha = 0.85f), fontSize = 14.sp, maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.width(520.dp))
        }
        Spacer(Modifier.height(18.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            if (item.isPlayable) SiloButton(if (item.resumeAt > 0) "▶  Resume" else "▶  Play", onPlay, Modifier.focusRequester(focus), primary = true)
            // Right from the last button stays put instead of jumping up to the menu.
            val last = Modifier.focusProperties { right = FocusRequester.Cancel }
            SiloButton("More info", onMore, if (item.isPlayable) last else last.focusRequester(focus))
        }
    }
}
