package com.cadicarp.silo.tv.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Text
import com.cadicarp.silo.tv.App
import com.cadicarp.silo.tv.BuildConfig
import com.cadicarp.silo.tv.Nav
import com.cadicarp.silo.tv.Screen
import com.cadicarp.silo.tv.data.ApiError
import com.cadicarp.silo.tv.data.Item
import com.cadicarp.silo.tv.data.ItemsPage
import com.cadicarp.silo.tv.data.Library
import com.cadicarp.silo.tv.data.SearchResults
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val SORTS = listOf("title" to "A–Z", "added" to "Recently added", "year" to "Newest", "rating" to "Top rated", "random" to "Shuffle")

private fun columns(shape: Shape) = when (shape) { Shape.Portrait -> 6; Shape.Square -> 5; Shape.Wide -> 3 }

@Composable
fun LibraryScreen(nav: Nav, library: Library) {
    var sort by rememberSaveable { mutableStateOf("title") }
    var unwatched by rememberSaveable { mutableStateOf(false) }
    val items = remember(sort, unwatched) { mutableStateListOf<Item>() }
    var total by remember(sort, unwatched) { mutableIntStateOf(-1) }
    var loading by remember(sort, unwatched) { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val grid = rememberLazyGridState()
    val scope = rememberCoroutineScope()
    val shape = if (library.type == "music") Shape.Square else Shape.Portrait
    val firstItem = remember { FocusRequester() }
    var focusedOnce by rememberSaveable { mutableStateOf(false) }

    fun loadMore() {
        if (loading || (total >= 0 && items.size >= total)) return
        loading = true
        scope.launch {
            try {
                var q = "/api/libraries/${library.id}/items?limit=60&offset=${items.size}&sort=$sort"
                if (unwatched) q += "&watched=unwatched"
                val page: ItemsPage = App.api.get(q)
                total = page.total
                items.addAll(page.items)
                error = null
            } catch (e: ApiError) {
                error = e.message
            } finally {
                loading = false
            }
        }
    }
    LaunchedEffect(sort, unwatched) { loadMore() }

    Column(Modifier.fillMaxSize()) {
        NavBar(nav, LibraryCache.libraries, "lib${library.id}")
        Row(Modifier.padding(horizontal = 48.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(library.name, color = TextColor, fontSize = 22.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(end = 12.dp))
            SORTS.forEach { (key, label) -> SiloButton(label, { if (sort != key) sort = key }, primary = sort == key) }
            if (library.type != "music") SiloButton(if (unwatched) "Unwatched only" else "All", { unwatched = !unwatched }, primary = unwatched)
        }
        Spacer(Modifier.height(16.dp))
        if (items.isEmpty()) {
            Message(error ?: if (total == 0) "Nothing here yet." else "Loading…")
        } else {
            LazyVerticalGrid(
                columns = GridCells.Fixed(columns(shape)),
                state = grid,
                contentPadding = PaddingValues(start = 48.dp, end = 48.dp, bottom = 40.dp),
                horizontalArrangement = Arrangement.spacedBy(18.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                itemsIndexed(items, key = { _, it -> it.id }) { i, item ->
                    if (i >= items.size - 14) LaunchedEffect(items.size) { loadMore() }
                    PosterCard(item, shape, onClick = { open(nav, item) }, modifier = if (i == 0) Modifier.focusRequester(firstItem) else Modifier, fill = true)
                    if (i == 0) LaunchedEffect(Unit) { if (!focusedOnce) { focusedOnce = true; runCatching { firstItem.requestFocus() } } }
                }
            }
        }
    }
}

@Composable
fun SearchScreen(nav: Nav) {
    var query by rememberSaveable { mutableStateOf("") }
    var results by remember { mutableStateOf<List<Item>>(emptyList()) }
    var status by remember { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }

    LaunchedEffect(query) {
        val q = query.trim()
        if (q.length < 2) { results = emptyList(); status = ""; return@LaunchedEffect }
        delay(350)
        try {
            results = App.api.get<SearchResults>("/api/search?q=${java.net.URLEncoder.encode(q, "UTF-8")}").results
            status = if (results.isEmpty()) "Nothing matches “$q”." else ""
        } catch (e: ApiError) {
            status = e.message ?: ""
        }
    }

    Column(Modifier.fillMaxSize()) {
        NavBar(nav, LibraryCache.libraries, "search")
        Field(query, { query = it }, "Search movies, shows, music", Modifier.padding(horizontal = 48.dp).width(520.dp).focusRequester(focus), imeAction = ImeAction.Search)
        Spacer(Modifier.height(20.dp))
        if (results.isEmpty()) {
            Text(status, color = Muted, fontSize = 16.sp, modifier = Modifier.padding(horizontal = 48.dp))
        } else {
            LazyVerticalGrid(
                columns = GridCells.Fixed(6),
                contentPadding = PaddingValues(start = 48.dp, end = 48.dp, bottom = 40.dp),
                horizontalArrangement = Arrangement.spacedBy(18.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                itemsIndexed(results, key = { _, it -> it.id }) { _, item ->
                    PosterCard(item, if (shapeFor(item) == Shape.Wide) Shape.Portrait else shapeFor(item), onClick = { open(nav, item) }, fill = true)
                }
            }
        }
    }
}

@Composable
fun SettingsScreen(nav: Nav) {
    var directPlay by remember { mutableStateOf(App.settings.directPlay) }
    var note by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    val me = App.me
    val first = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { first.requestFocus() } }

    Column(Modifier.fillMaxSize()) {
        NavBar(nav, LibraryCache.libraries, "settings")
        Column(Modifier.padding(horizontal = 48.dp)) {
            Text("Settings", color = TextColor, fontSize = 22.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(18.dp))
            Line("Server", App.settings.server)
            Line("Signed in as", me?.let { (it.displayName ?: it.username) + if (it.isAdmin) " (admin)" else "" } ?: "")
            Line("App", "Silo for Google TV ${BuildConfig.VERSION_NAME}")
            Spacer(Modifier.height(24.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                SiloButton(if (directPlay) "Direct play: On" else "Direct play: Off", {
                    directPlay = !directPlay
                    App.settings.directPlay = directPlay
                }, Modifier.focusRequester(first))
                if ((me?.profileCount ?: 0) > 1) SiloButton("Switch profile", { nav.go(Screen.Profiles) })
                SiloButton("Sign out of this TV", {
                    scope.launch {
                        runCatching { App.api.send("POST", "/api/logout") }
                        App.settings.token = ""
                        App.me = null
                        nav.reset(Screen.SignIn)
                    }
                })
                SiloButton("Change server", { nav.go(Screen.Server) })
            }
            Spacer(Modifier.height(16.dp))
            Text(
                "Direct play sends files the TV can decode as they are. Turn it off to always use the server's adaptive stream, which can help on weak Wi-Fi.",
                color = Muted, fontSize = 14.sp, modifier = Modifier.width(620.dp),
            )
            if (note.isNotEmpty()) Text(note, color = Color(0xFFEF6A5B))
        }
    }
}

@Composable
private fun Line(label: String, value: String) {
    Row(Modifier.padding(vertical = 4.dp)) {
        Text(label, color = Muted, fontSize = 16.sp, modifier = Modifier.width(180.dp))
        Text(value, color = TextColor, fontSize = 16.sp)
    }
}
